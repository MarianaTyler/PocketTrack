<?php
// ============================================================
//  categories.php - lectura de categorías (solo lectura)
//
//  Las categorías son globales y predefinidas; el usuario NO las
//  crea desde la API (renombrar "Personalizada" es cosa de la app,
//  guardado en localStorage). Por eso este endpoint solo permite
//  leer: GET, HEAD y OPTIONS (este último lo responde db.php).
//
//  Respuestas con la forma { ok, data, message, error }.
// ============================================================

require __DIR__ . '/db.php';

$method = $_SERVER['REQUEST_METHOD'];

function respond(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload);
    exit;
}

function formatCategory(array $r): array {
    return [
        'id'         => (int) $r['id'],
        'name'       => $r['name'],
        'created_at' => $r['created_at'],
    ];
}

switch ($method) {

    // ---------- GET / HEAD : leer ----------
    case 'GET':
    case 'HEAD':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : null;

        // Una sola categoría por id
        if ($id !== null) {
            $stmt = $pdo->prepare('SELECT * FROM categories WHERE id = ? LIMIT 1');
            $stmt->execute([$id]);
            $row = $stmt->fetch();
            if (!$row) {
                if ($method === 'HEAD') { http_response_code(404); exit; }
                respond(404, ['ok' => false, 'error' => 'Categoría no encontrada']);
            }
            if ($method === 'HEAD') { http_response_code(200); exit; }
            respond(200, ['ok' => true, 'data' => formatCategory($row)]);
        }

        // Lista completa (ordenada por id: primero las predefinidas)
        $stmt = $pdo->query('SELECT * FROM categories ORDER BY id');
        $rows = array_map('formatCategory', $stmt->fetchAll());
        if ($method === 'HEAD') { http_response_code(200); exit; }
        respond(200, ['ok' => true, 'data' => $rows]);

    // ---------- Cualquier otro método ----------
    default:
        header('Allow: GET, HEAD, OPTIONS');
        respond(405, ['ok' => false, 'error' => 'Método no permitido']);
}
