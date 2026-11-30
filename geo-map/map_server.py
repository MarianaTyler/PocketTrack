"""
============================================================
 map_server.py - Mapa de gastos de PocketTracker con leafmap
------------------------------------------------------------
 Servicio pequeño en Python que lee los gastos de MySQL
 (base login_app, la misma de XAMPP) y dibuja un mapa
 interactivo con leafmap. La app Ionic lo muestra dentro de
 la pestaña "Mapa" con un <iframe>.

 Endpoints:
   GET /salud
       -> {"ok": true, "db": true}  (lo usa la app para saber
          si el servicio y la base responden)

   GET /mapa?user_id=1&lat=24.02&lng=-104.65&radio=1000
       -> página HTML con el mapa:
          * las geocercas del usuario (vallas con etiqueta y color);
            se muestran u ocultan desde la app sin recargar, y el
            mapa tiene un modo de dibujo para crear vallas nuevas;
          * un círculo por gasto, con color según su categoría
            y una ventana con descripción, monto y fecha;
          * capa de mapa de calor ponderada por monto;
          * si llegan lat/lng: marcador "Estás aquí", círculo
            del radio elegido y un resumen de los gastos que
            hay dentro de ese radio (funcionalidad por ubicación).

   Geocercas (CRUD, JSON):
   GET    /geocercas?user_id=1      lista + gastos y total dentro
   POST   /geocercas                crea   {user_id,name,color,points}
   PATCH  /geocercas/<id>           cambia {user_id,name?,color?,active?,points?}
   DELETE /geocercas/<id>?user_id=1 elimina
   GET    /geocercas/<id>/resumen?user_id=1
          total del mes y gastos frecuentes dentro de la zona
          (lo usa la regla de contexto R1 "Gasto rápido en zona")

 Ejecutar (Windows, en esta carpeta):
   python -m venv .venv
   .venv\\Scripts\\activate
   pip install -r requirements.txt
   python map_server.py          -> http://0.0.0.0:8000
============================================================
"""
from __future__ import annotations

import html
import json
import math
import os
import re
from datetime import date
from decimal import Decimal

import folium
import leafmap.foliumap as leafmap
import pandas as pd
import pymysql
from flask import Flask, Response, jsonify, request
from jinja2 import Template

# ------------------------------------------------------------
#  Configuración (mismos valores que login-api/db.php)
#  Se pueden cambiar con variables de entorno sin tocar código.
# ------------------------------------------------------------
DB = {
    "host": os.getenv("DB_HOST", "127.0.0.1"),
    "port": int(os.getenv("DB_PORT", "3307")),
    "user": os.getenv("DB_USER", "root"),
    "password": os.getenv("DB_PASSWORD", ""),
    "database": os.getenv("DB_NAME", "login_app"),
    "charset": "utf8mb4",
    "cursorclass": pymysql.cursors.DictCursor,
    "connect_timeout": 5,
}
HOST = os.getenv("HOST", "0.0.0.0")   # 0.0.0.0 = acepta conexiones del celular
PORT = int(os.getenv("PORT", "8000"))

# Centro por defecto si no hay ubicación ni gastos (Durango, Dgo.)
DEFAULT_CENTER = (24.0277, -104.6532)

# Radio permitido para la búsqueda por cercanía (metros)
MIN_RADIUS, MAX_RADIUS, DEFAULT_RADIUS = 100, 20000, 1000

# Un color por categoría (paleta verde de la app + contrastes)
CATEGORY_COLORS = {
    "Comida": "#27ae60",
    "Transporte": "#2980b9",
    "Entretenimiento": "#8e44ad",
    "Hogar": "#d35400",
    "Salud": "#c0392b",
    "Otros": "#7f8c8d",
}
FALLBACK_COLOR = "#16a085"

# Reglas de las geocercas
GEOFENCE_MIN_NODES, GEOFENCE_MAX_NODES = 3, 100
GEOFENCE_NAME_MAX = 60
HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")

app = Flask(__name__)
app.json.ensure_ascii = False   # JSON con acentos legibles ("Café", no "Caf\u00e9")


# ------------------------------------------------------------
#  Utilidades
# ------------------------------------------------------------
def get_connection():
    return pymysql.connect(**DB)


def to_float(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, Decimal):
        return float(value)
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Distancia en metros entre dos coordenadas (fórmula de Haversine)."""
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def zoom_for_radius(radius: int) -> int:
    """Zoom para que el círculo del radio quepa en la pantalla del celular."""
    if radius <= 500:
        return 15
    if radius <= 1000:
        return 14
    if radius <= 2500:
        return 13
    return 12


def fmt_money(value: float) -> str:
    return f"${value:,.2f}"


def fmt_distance(meters: float) -> str:
    return f"{meters:.0f} m" if meters < 1000 else f"{meters / 1000:.1f} km"


def parse_coord(name: str, low: float, high: float) -> float | None:
    raw = request.args.get(name)
    if raw is None or raw == "":
        return None
    try:
        v = float(raw)
    except ValueError:
        return None
    return v if low <= v <= high else None


def load_expenses(user_id: int) -> list[dict]:
    """Gastos del usuario que tienen ubicación, con el nombre de su categoría."""
    sql = """
        SELECT e.id, e.description, e.amount, e.date, e.payment_method, e.note,
               e.category_id, e.latitude, e.longitude, c.name AS category
          FROM expenses e
          LEFT JOIN categories c ON c.id = e.category_id
         WHERE e.user_id = %s
           AND e.latitude IS NOT NULL AND e.longitude IS NOT NULL
         ORDER BY e.date DESC, e.id DESC
    """
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute(sql, (user_id,))
        rows = cur.fetchall()
    out = []
    for r in rows:
        lat, lng = to_float(r["latitude"]), to_float(r["longitude"])
        if lat is None or lng is None:
            continue
        out.append({
            "id": r["id"],
            "description": r["description"],
            "amount": to_float(r["amount"]) or 0.0,
            "date": str(r["date"]),
            "payment_method": r["payment_method"],
            "note": r.get("note"),
            "category_id": r["category_id"],
            "category": r["category"] or "Sin categoría",
            "latitude": lat,
            "longitude": lng,
        })
    return out


def message_page(title: str, text: str, status: int = 200) -> Response:
    """Página simple para errores, con el mismo estilo de la app."""
    body = f"""<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{{font-family:system-ui,sans-serif;background:#eef1f6;margin:0;
display:flex;align-items:center;justify-content:center;height:100vh}}
.c{{background:#fff;border-radius:16px;padding:20px;max-width:320px;text-align:center;
box-shadow:0 6px 20px rgba(31,45,61,.08)}}h3{{color:#c0392b;margin:0 0 8px}}
p{{color:#56606b;margin:0;font-size:14px}}</style></head>
<body><div class="c"><h3>{html.escape(title)}</h3><p>{html.escape(text)}</p></div></body></html>"""
    return Response(body, status=status, mimetype="text/html")


# ------------------------------------------------------------
#  Construcción del mapa con leafmap
# ------------------------------------------------------------
def build_map(expenses: list[dict], here: tuple[float, float] | None, radius: int,
              geofences: list[dict] | None = None) -> str:
    geofences = geofences or []
    # Centro: mi ubicación > último gasto > primera geocerca > centro por defecto
    if here:
        center = here
    elif expenses:
        center = (expenses[0]["latitude"], expenses[0]["longitude"])
    elif geofences:
        center = tuple(polygon_center(geofences[0]["points"]))
    else:
        center = DEFAULT_CENTER

    m = leafmap.Map(
        center=list(center),
        zoom=zoom_for_radius(radius) if here else 13,
        draw_control=False,
        measure_control=False,
        fullscreen_control=False,
        search_control=False,
        locate_control=False,
        scale_control=True,
        layers_control=False,
    )
    m.add_basemap("OpenStreetMap")

    # --- Capa 1: un círculo por gasto, coloreado por categoría ---
    markers = folium.FeatureGroup(name="Gastos", show=True)
    for e in expenses:
        color = CATEGORY_COLORS.get(e["category"], FALLBACK_COLOR)
        dist_txt = ""
        if here:
            d = haversine_m(here[0], here[1], e["latitude"], e["longitude"])
            dist_txt = f"<br><small>A {fmt_distance(d)} de ti</small>"
        popup = (
            f"<b>{html.escape(e['description'])}</b><br>"
            f"{fmt_money(e['amount'])} · {html.escape(e['category'])}<br>"
            f"<small>{e['date']} · {html.escape(e['payment_method'])}</small>{dist_txt}"
        )
        folium.CircleMarker(
            location=[e["latitude"], e["longitude"]],
            radius=7 + min(e["amount"] / 250, 9),   # más grande = más gasto
            color="#ffffff",
            weight=2,
            fill=True,
            fill_color=color,
            fill_opacity=0.9,
            popup=folium.Popup(popup, max_width=240),
            tooltip=f"{e['description']} · {fmt_money(e['amount'])}",
        ).add_to(markers)
    markers.add_to(m)

    # --- Capa 2: mapa de calor ponderado por monto (leafmap) ---
    if len(expenses) >= 2:
        df = pd.DataFrame(expenses)[["latitude", "longitude", "amount"]]
        m.add_heatmap(df, latitude="latitude", longitude="longitude",
                      value="amount", name="Zonas de mayor gasto", radius=30, show=False)

    # --- Funcionalidad por ubicación: gastos dentro del radio ---
    if here:
        folium.Circle(
            location=list(here), radius=radius, color="#27ae60", weight=2,
            fill=True, fill_color="#27ae60", fill_opacity=0.08,
            tooltip=f"Radio de {fmt_distance(radius)}",
        ).add_to(m)
        folium.Marker(
            location=list(here),
            tooltip="Estás aquí",
            popup=f"Estás aquí<br><small>{here[0]:.6f}, {here[1]:.6f}</small>",
            icon=folium.Icon(color="blue", icon="user", prefix="fa"),
        ).add_to(m)

        nearby = [e for e in expenses
                  if haversine_m(here[0], here[1], e["latitude"], e["longitude"]) <= radius]
        total = sum(e["amount"] for e in nearby)
        if nearby:
            by_cat: dict[str, float] = {}
            for e in nearby:
                by_cat[e["category"]] = by_cat.get(e["category"], 0) + e["amount"]
            top = max(by_cat, key=by_cat.get)
            summary = (f"<b>{len(nearby)} gasto(s)</b> a menos de {fmt_distance(radius)}<br>"
                       f"Total: <b>{fmt_money(total)}</b><br>"
                       f"<small>Más gastas en: {html.escape(top)}</small>")
        else:
            summary = f"Sin gastos registrados a menos de {fmt_distance(radius)}"
        add_box(m, summary, "topright")
    elif not expenses:
        add_box(m, "Aún no tienes gastos con ubicación.<br>"
                   "<small>Guarda uno desde Agregar con la ubicación activada.</small>", "topright")

    # Leyenda compacta con las categorías que aparecen en el mapa
    present = sorted({e["category"] for e in expenses})
    if present:
        items = "".join(
            f'<div style="display:flex;align-items:center;gap:6px;margin:2px 0">'
            f'<span style="width:10px;height:10px;border-radius:50%;flex:none;'
            f'background:{CATEGORY_COLORS.get(c, FALLBACK_COLOR)}"></span>{html.escape(c)}</div>'
            for c in present)
        # Plegable (cerrada por defecto) para no tapar las geocercas
        add_box(m, f'<details><summary style="cursor:pointer;font-weight:700;font-size:12px">'
                   f'Categorías</summary>{items}</details>', "bottomright",
                bottom_offset=34, accent=False)

    # Créditos y escala más pequeños: el mapa se ve en un iframe angosto
    m.get_root().header.add_child(folium.Element(
        "<style>.leaflet-control-attribution{font-size:9px!important;line-height:1.3}"
        ".leaflet-control-scale-line{font-size:9px}</style>"))

    # Control de capas (Gastos / Zonas de mayor gasto) debajo del zoom
    folium.LayerControl(position="topleft", collapsed=True).add_to(m)

    # Geocercas + modo de dibujo (controlados desde la app)
    add_geofence_layer(m, markers, geofences, expenses)

    # Encuadrar todos los puntos si no hay ubicación actual
    if not here and len(expenses) > 1:
        lats = [e["latitude"] for e in expenses]
        lngs = [e["longitude"] for e in expenses]
        folium.Map.fit_bounds(m, [[min(lats), min(lngs)], [max(lats), max(lngs)]],
                              padding=(40, 40), max_zoom=16)

    # Ojo: NO se usa m.to_html(). leafmap guarda el mapa en un archivo
    # temporal y lo vuelve a leer con open() sin indicar la codificación;
    # en Windows eso usa cp1252 y los acentos salen como "CafÃ©".
    # render() devuelve el HTML directo en memoria, ya en UTF-8.
    return m.get_root().render()


def add_box(m, inner_html: str, position: str, bottom_offset: int = 12, accent: bool = True) -> None:
    """Recuadro fijo sobre el mapa (resumen, aviso o leyenda)."""
    side = "right" if "right" in position else "left"
    vert = f"top:12px" if "top" in position else f"bottom:{bottom_offset}px"
    border = "border-left:4px solid #27ae60;" if accent else ""
    box = f"""
    <div class="pt-box" style="position:fixed;{vert};{side}:12px;z-index:9999;background:rgba(255,255,255,.96);
         border-radius:12px;padding:8px 11px;font:12.5px system-ui,sans-serif;color:#1f2d3d;
         box-shadow:0 4px 14px rgba(0,0,0,.18);max-width:210px;{border}">
      {inner_html}
    </div>"""
    m.get_root().html.add_child(folium.Element(box))


# ------------------------------------------------------------
#  Geocercas: validación, geometría y base de datos
# ------------------------------------------------------------
def point_in_polygon(lat: float, lng: float, points: list[list[float]]) -> bool:
    """Ray casting: ¿el punto (lat, lng) está dentro del polígono?"""
    inside = False
    n = len(points)
    j = n - 1
    for i in range(n):
        yi, xi = points[i]
        yj, xj = points[j]
        if (xi > lng) != (xj > lng):
            cross = (yj - yi) * (lng - xi) / (xj - xi) + yi
            if lat < cross:
                inside = not inside
        j = i
    return inside


def polygon_center(points: list[list[float]]) -> list[float]:
    return [sum(p[0] for p in points) / len(points), sum(p[1] for p in points) / len(points)]


def polygon_area(points: list[list[float]]) -> float:
    """Área aproximada (grados²) con la fórmula del zapato, para descartar líneas rectas."""
    a = 0.0
    for i in range(len(points)):
        y1, x1 = points[i]
        y2, x2 = points[(i + 1) % len(points)]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2


def clean_points(raw) -> list[list[float]] | str:
    """Valida los nodos. Devuelve la lista limpia o un mensaje de error."""
    if not isinstance(raw, list):
        return "Los nodos deben ser una lista de [latitud, longitud]"
    pts: list[list[float]] = []
    for item in raw:
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            return "Cada nodo debe ser [latitud, longitud]"
        try:
            lat, lng = float(item[0]), float(item[1])
        except (TypeError, ValueError):
            return "Las coordenadas de los nodos deben ser números"
        if not (-90 <= lat <= 90 and -180 <= lng <= 180):
            return "Hay un nodo con coordenadas fuera de rango"
        p = [round(lat, 6), round(lng, 6)]
        if not pts or pts[-1] != p:          # ignora toques repetidos en el mismo punto
            pts.append(p)
    if len(pts) > 1 and pts[0] == pts[-1]:   # la figura se cierra sola
        pts.pop()
    if len(pts) < GEOFENCE_MIN_NODES:
        return f"La valla necesita al menos {GEOFENCE_MIN_NODES} nodos"
    if len(pts) > GEOFENCE_MAX_NODES:
        return f"La valla puede tener máximo {GEOFENCE_MAX_NODES} nodos"
    if polygon_area(pts) < 1e-10:
        return "Los nodos no forman un área (están en línea recta)"
    return pts


def clean_name(raw) -> str | None:
    if not isinstance(raw, str):
        return None
    name = " ".join(raw.split())
    return name if 1 <= len(name) <= GEOFENCE_NAME_MAX else None


def row_to_geofence(r: dict) -> dict:
    try:
        points = json.loads(r["points"])
    except (TypeError, ValueError):
        points = []
    return {
        "id": r["id"],
        "user_id": r["user_id"],
        "name": r["name"],
        "color": r["color"],
        "active": bool(r["active"]),
        "points": points,
        "created_at": str(r["created_at"]),
        "updated_at": str(r["updated_at"]),
    }


def load_geofences(user_id: int) -> list[dict]:
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT * FROM geofences WHERE user_id = %s ORDER BY created_at, id", (user_id,))
        return [row_to_geofence(r) for r in cur.fetchall()]


def find_geofence(geofence_id: int, user_id: int) -> dict | None:
    with get_connection() as conn, conn.cursor() as cur:
        cur.execute("SELECT * FROM geofences WHERE id = %s AND user_id = %s", (geofence_id, user_id))
        r = cur.fetchone()
    return row_to_geofence(r) if r else None


def add_stats(geofences: list[dict], expenses: list[dict]) -> list[dict]:
    """Agrega a cada geocerca cuántos gastos hay dentro y cuánto suman."""
    for g in geofences:
        inside = [e for e in expenses
                  if len(g["points"]) >= 3 and point_in_polygon(e["latitude"], e["longitude"], g["points"])]
        g["count"] = len(inside)
        g["total"] = round(sum(e["amount"] for e in inside), 2)
    return geofences


def json_error(status: int, message: str):
    return jsonify(ok=False, error=message), status


def db_error_response(e: Exception):
    code = e.args[0] if getattr(e, "args", None) else None
    if code == 1146:   # la tabla no existe
        return json_error(500, "Falta crear la tabla de geocercas: ejecuta geocercas.sql en phpMyAdmin")
    if code == 1452:   # el usuario no existe (llave foránea)
        return json_error(409, "El usuario no existe")
    if isinstance(e, pymysql.err.OperationalError):
        return json_error(503, "Base de datos no disponible: revisa que MySQL esté encendido")
    return json_error(500, "Error interno al guardar la geocerca")


# ------------------------------------------------------------
#  Geocercas en el mapa + modo de dibujo
#  Todo esto corre dentro del iframe. La app (Ionic) habla con el
#  mapa con postMessage:
#    app -> mapa: draw-start, draw-undo, draw-color, draw-stop,
#                 geofence-visible, geofence-focus
#    mapa -> app: pt-map-ready, pt-draw-nodes (nodos actuales)
# ------------------------------------------------------------
GEOFENCE_JS = r"""
(function () {
  var map = __MAP__;
  var expenseLayer = __MARKERS__;
  var GEOFENCES = __GEOFENCES__;

  function esc(s) { var d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
  function money(n) { return '$' + Number(n).toLocaleString('es-MX', {minimumFractionDigits: 2, maximumFractionDigits: 2}); }
  function post(msg) { msg.source = 'pt-map'; try { window.parent.postMessage(msg, '*'); } catch (e) {} }

  // ---------- Geocercas guardadas ----------
  var fences = L.featureGroup().addTo(map);
  var layers = {};
  GEOFENCES.forEach(function (g) {
    var poly = L.polygon(g.points, {color: g.color, weight: 3, fillColor: g.color, fillOpacity: 0.18});
    poly.bindTooltip(esc(g.name), {permanent: true, direction: 'center', className: 'pt-gf-label'});
    poly.bindPopup('<b>' + esc(g.name) + '</b><br>' + g.count + ' gasto(s) dentro<br>Total: <b>' + money(g.total) + '</b>');
    layers[g.id] = poly;
    if (g.active) fences.addLayer(poly);
  });

  function setVisible(id, visible) {
    var p = layers[id]; if (!p) return;
    if (visible) { if (!fences.hasLayer(p)) fences.addLayer(p); }
    else { fences.removeLayer(p); }
  }
  function focusFence(id) {
    var p = layers[id]; if (!p) return;
    setVisible(id, true);
    map.fitBounds(p.getBounds(), {padding: [30, 30], maxZoom: 17});
  }

  // ---------- Modo de dibujo: nodos conectados ----------
  var drawing = false, nodes = [], color = '#27ae60', hidExpenses = false;
  var drawLayer = L.layerGroup().addTo(map);

  function redraw() {
    drawLayer.clearLayers();
    if (!nodes.length) return;
    if (nodes.length >= 3) {
      L.polygon(nodes, {stroke: false, fillColor: color, fillOpacity: 0.18, interactive: false}).addTo(drawLayer);
      L.polyline([nodes[nodes.length - 1], nodes[0]], {color: color, weight: 2, dashArray: '6 6', interactive: false}).addTo(drawLayer);
    }
    L.polyline(nodes, {color: color, weight: 3, interactive: false}).addTo(drawLayer);
    nodes.forEach(function (n, i) {
      L.circleMarker(n, {radius: i === 0 ? 8 : 6, color: color, weight: 3, fillColor: '#fff', fillOpacity: 1, interactive: false})
        .bindTooltip(String(i + 1), {permanent: true, direction: 'top', offset: [0, -6], className: 'pt-node-label'})
        .addTo(drawLayer);
    });
  }
  function emit() {
    post({type: 'pt-draw-nodes', points: nodes.map(function (n) { return [+n[0].toFixed(6), +n[1].toFixed(6)]; })});
  }
  function startDraw(c) {
    drawing = true; nodes = []; if (c) color = c;
    document.body.classList.add('pt-drawing');
    if (expenseLayer && map.hasLayer(expenseLayer)) { map.removeLayer(expenseLayer); hidExpenses = true; }
    map.closePopup(); map.doubleClickZoom.disable();
    redraw(); emit();
  }
  function stopDraw() {
    drawing = false; nodes = []; redraw();
    document.body.classList.remove('pt-drawing');
    if (hidExpenses) { map.addLayer(expenseLayer); hidExpenses = false; }
    map.doubleClickZoom.enable();
  }

  map.on('click', function (e) {
    if (!drawing || nodes.length >= __MAX_NODES__) return;
    nodes.push([e.latlng.lat, e.latlng.lng]);
    redraw(); emit();
  });
  map.on('popupopen', function () { if (drawing) map.closePopup(); });

  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (!d || d.target !== 'pt-map') return;
    switch (d.type) {
      case 'draw-start': startDraw(d.color); break;
      case 'draw-undo': nodes.pop(); redraw(); emit(); break;
      case 'draw-color': color = d.color || color; redraw(); break;
      case 'draw-stop': stopDraw(); break;
      case 'geofence-visible': setVisible(d.id, !!d.visible); break;
      case 'geofence-focus': focusFence(d.id); break;
    }
  });

  post({type: 'pt-map-ready'});
})();
"""

GEOFENCE_CSS = """
<style>
.pt-gf-label{background:rgba(255,255,255,.92);border:0;border-radius:8px;box-shadow:0 2px 6px rgba(0,0,0,.2);
  font:700 11.5px system-ui,sans-serif;color:#1f2d3d;padding:2px 7px}
.pt-gf-label:before{display:none}
.pt-node-label{background:#1f2d3d;color:#fff;border:0;border-radius:6px;font:700 10px system-ui,sans-serif;padding:1px 5px}
.pt-node-label:before{display:none}
body.pt-drawing .pt-box{display:none}
body.pt-drawing .leaflet-container{cursor:crosshair}
</style>
"""


def add_geofence_layer(m, markers, geofences: list[dict], expenses: list[dict]) -> None:
    """Dibuja las geocercas y agrega el modo de dibujo al mapa de leafmap."""
    add_stats(geofences, expenses)
    data = [{"id": g["id"], "name": g["name"], "color": g["color"], "active": g["active"],
             "points": g["points"], "count": g["count"], "total": g["total"]} for g in geofences]
    js = (GEOFENCE_JS
          .replace("__MAP__", m.get_name())
          .replace("__MARKERS__", markers.get_name())
          .replace("__GEOFENCES__", json.dumps(data, ensure_ascii=False).replace("</", "<\\/"))
          .replace("__MAX_NODES__", str(GEOFENCE_MAX_NODES)))
    m.get_root().header.add_child(folium.Element(GEOFENCE_CSS))
    # Se agrega como hijo del mapa para que su script corra DESPUÉS de crear el mapa
    macro = folium.MacroElement()
    macro._template = Template("{% macro script(this, kwargs) %}{% raw %}" + js + "{% endraw %}{% endmacro %}")
    m.add_child(macro)


# ------------------------------------------------------------
#  Rutas
# ------------------------------------------------------------
@app.after_request
def cors(resp: Response) -> Response:
    # La app (http://localhost en Android / :8100 en navegador) consulta /salud
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PATCH, DELETE, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Cache-Control"] = "no-store"
    # Todas las respuestas de texto van en UTF-8 (acentos y ñ)
    if resp.mimetype in ("text/html", "application/json") and "charset" not in resp.content_type:
        resp.content_type = f"{resp.mimetype}; charset=utf-8"
    return resp


@app.get("/salud")
def salud():
    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute("SELECT 1")
        return jsonify(ok=True, db=True)
    except Exception:
        return jsonify(ok=True, db=False), 503


@app.get("/mapa")
def mapa():
    user_id = request.args.get("user_id", type=int)
    if not user_id or user_id <= 0:
        return message_page("Falta el usuario", "La app debe enviar ?user_id=", 422)

    lat = parse_coord("lat", -90, 90)
    lng = parse_coord("lng", -180, 180)
    here = (lat, lng) if lat is not None and lng is not None else None

    radius = request.args.get("radio", default=DEFAULT_RADIUS, type=int)
    radius = max(MIN_RADIUS, min(MAX_RADIUS, radius))

    try:
        expenses = load_expenses(user_id)
    except pymysql.err.OperationalError as e:
        # 1054 = columna desconocida (falta correr geolocalizacion.sql)
        if e.args and e.args[0] == 1054:
            return message_page("Falta actualizar la base",
                                "Ejecuta geolocalizacion.sql en phpMyAdmin.", 500)
        return message_page("Base de datos no disponible",
                            "Revisa que MySQL esté encendido en XAMPP.", 503)
    except Exception:
        return message_page("Error al leer los gastos", "Intenta de nuevo en un momento.", 500)

    # Las geocercas son opcionales: si la tabla aún no existe, el mapa sale sin ellas
    try:
        geofences = load_geofences(user_id)
    except Exception:
        geofences = []

    page = build_map(expenses, here, radius, geofences)
    return Response(page, mimetype="text/html", content_type="text/html; charset=utf-8")


# ------------------------------------------------------------
#  Geocercas (CRUD)
# ------------------------------------------------------------
@app.route("/geocercas", methods=["OPTIONS"])
@app.route("/geocercas/<int:geofence_id>", methods=["OPTIONS"])
def geocercas_preflight(geofence_id: int | None = None):
    return Response(status=204)


@app.get("/geocercas")
def geocercas_list():
    user_id = request.args.get("user_id", type=int)
    if not user_id or user_id <= 0:
        return json_error(422, "Falta user_id")
    try:
        geofences = load_geofences(user_id)
        expenses = load_expenses(user_id)
    except Exception as e:
        return db_error_response(e)
    return jsonify(ok=True, data=add_stats(geofences, expenses))


@app.post("/geocercas")
def geocercas_create():
    body = request.get_json(silent=True) or {}
    user_id = body.get("user_id")
    if not isinstance(user_id, int) or user_id <= 0:
        return json_error(422, "Falta user_id")
    name = clean_name(body.get("name"))
    if not name:
        return json_error(422, f"La etiqueta es obligatoria (máximo {GEOFENCE_NAME_MAX} caracteres)")
    color = body.get("color", "#27ae60")
    if not isinstance(color, str) or not HEX_COLOR.match(color):
        return json_error(422, "El color debe tener formato #RRGGBB")
    points = clean_points(body.get("points"))
    if isinstance(points, str):
        return json_error(422, points)
    active = 0 if body.get("active") is False else 1

    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute(
                "INSERT INTO geofences (user_id, name, color, points, active) VALUES (%s, %s, %s, %s, %s)",
                (user_id, name, color.lower(), json.dumps(points), active))
            conn.commit()
            new_id = cur.lastrowid
        g = find_geofence(new_id, user_id)
        add_stats([g], load_expenses(user_id))
    except Exception as e:
        return db_error_response(e)
    return jsonify(ok=True, message="Geocerca creada", data=g), 201


@app.patch("/geocercas/<int:geofence_id>")
def geocercas_update(geofence_id: int):
    body = request.get_json(silent=True) or {}
    user_id = body.get("user_id")
    if not isinstance(user_id, int) or user_id <= 0:
        return json_error(422, "Falta user_id")

    sets, params = [], []
    if "name" in body:
        name = clean_name(body["name"])
        if not name:
            return json_error(422, f"La etiqueta es obligatoria (máximo {GEOFENCE_NAME_MAX} caracteres)")
        sets.append("name = %s"); params.append(name)
    if "color" in body:
        if not isinstance(body["color"], str) or not HEX_COLOR.match(body["color"]):
            return json_error(422, "El color debe tener formato #RRGGBB")
        sets.append("color = %s"); params.append(body["color"].lower())
    if "active" in body:
        if not isinstance(body["active"], bool):
            return json_error(422, "active debe ser true o false")
        sets.append("active = %s"); params.append(1 if body["active"] else 0)
    if "points" in body:
        points = clean_points(body["points"])
        if isinstance(points, str):
            return json_error(422, points)
        sets.append("points = %s"); params.append(json.dumps(points))
    if not sets:
        return json_error(422, "Ningún campo para actualizar")

    try:
        if not find_geofence(geofence_id, user_id):
            return json_error(404, "La geocerca no existe")
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute(f"UPDATE geofences SET {', '.join(sets)} WHERE id = %s AND user_id = %s",
                        (*params, geofence_id, user_id))
            conn.commit()
        g = find_geofence(geofence_id, user_id)
        add_stats([g], load_expenses(user_id))
    except Exception as e:
        return db_error_response(e)
    return jsonify(ok=True, message="Geocerca actualizada", data=g)


@app.get("/geocercas/<int:geofence_id>/resumen")
def geocercas_summary(geofence_id: int):
    """
    Resumen de una zona para la regla R1 (Gasto rápido en zona):
      - month_total / month_count: gastos del mes actual dentro de la valla
      - frequent: los gastos que más se repiten dentro de la valla
        (misma descripción, monto y categoría), para repetirlos con un toque
    """
    user_id = request.args.get("user_id", type=int)
    if not user_id or user_id <= 0:
        return json_error(422, "Falta user_id")
    try:
        g = find_geofence(geofence_id, user_id)
        if not g:
            return json_error(404, "La geocerca no existe")
        expenses = load_expenses(user_id)
    except Exception as e:
        return db_error_response(e)

    inside = [e for e in expenses if point_in_polygon(e["latitude"], e["longitude"], g["points"])]
    month = date.today().strftime("%Y-%m")
    this_month = [e for e in inside if e["date"].startswith(month)]

    groups: dict[tuple, dict] = {}
    for e in inside:   # vienen del más reciente al más antiguo
        key = (e["description"].strip().lower(), round(e["amount"], 2), e["category_id"])
        if key not in groups:
            groups[key] = {
                "description": e["description"].strip(),
                "amount": round(e["amount"], 2),
                "category_id": e["category_id"],
                "category": e["category"],
                "payment_method": e["payment_method"],
                "times": 0,
                "last_date": e["date"],
            }
        groups[key]["times"] += 1
    # Primero los más repetidos; si empatan, el más reciente
    frequent = sorted(groups.values(), key=lambda x: (x["times"], x["last_date"]), reverse=True)[:4]

    return jsonify(ok=True, data={
        "geofence_id": g["id"],
        "name": g["name"],
        "color": g["color"],
        "month": month,
        "month_total": round(sum(e["amount"] for e in this_month), 2),
        "month_count": len(this_month),
        "total_count": len(inside),
        "frequent": frequent,
    })


@app.delete("/geocercas/<int:geofence_id>")
def geocercas_delete(geofence_id: int):
    user_id = request.args.get("user_id", type=int)
    if not user_id or user_id <= 0:
        return json_error(422, "Falta user_id")
    try:
        with get_connection() as conn, conn.cursor() as cur:
            cur.execute("DELETE FROM geofences WHERE id = %s AND user_id = %s", (geofence_id, user_id))
            conn.commit()
            deleted = cur.rowcount
    except Exception as e:
        return db_error_response(e)
    if not deleted:
        return json_error(404, "La geocerca no existe")
    return jsonify(ok=True, message="Geocerca eliminada")


@app.get("/")
def index():
    return jsonify(ok=True, servicio="PocketTracker - mapa con leafmap",
                   endpoints=["/salud", "/mapa?user_id=1&lat=..&lng=..&radio=1000",
                              "/geocercas?user_id=1"])


if __name__ == "__main__":
    print(f"Mapa de gastos (leafmap) en http://{HOST}:{PORT}  ->  /mapa?user_id=1")
    app.run(host=HOST, port=PORT, debug=False)
