-- ============================================================
--  geocercas.sql
--  Tabla para las geocercas (vallas perimetrales) de cada usuario.
--
--  Cómo usarlo: phpMyAdmin (http://localhost:8080/phpmyadmin) ->
--  base login_app -> pestaña SQL -> pega esto y presiona
--  "Continuar". Solo se corre UNA vez.
--
--  points guarda los nodos de la valla como JSON, en orden:
--    [[24.027712, -104.653210], [24.0301, -104.6489], ...]
--  Se necesitan al menos 3 nodos para cerrar la figura.
-- ============================================================

CREATE TABLE IF NOT EXISTS geofences (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  user_id     INT          NOT NULL,
  name        VARCHAR(60)  NOT NULL,                  -- etiqueta visible en el mapa
  color       CHAR(7)      NOT NULL DEFAULT '#27ae60', -- formato #RRGGBB
  points      LONGTEXT     NOT NULL,                  -- nodos en JSON
  active      TINYINT(1)   NOT NULL DEFAULT 1,        -- 1 = visible en el mapa
  created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_geofences_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT chk_geofences_points CHECK (JSON_VALID(points))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE INDEX idx_geofences_user ON geofences (user_id);

-- Comprobación: debe mostrar las columnas de la tabla nueva
SHOW COLUMNS FROM geofences;
