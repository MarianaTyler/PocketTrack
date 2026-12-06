<?php
// ============================================================
//  profile.php - lectura, edición y borrado del perfil (usuario)
//
//    GET     ?id=  -> datos del perfil (sin password_hash)
//    PUT     ?id=  -> actualizar básicos + correo (+ contraseña opcional)
//    PATCH   ?id=  -> igual que PUT (alias)
//    DELETE  ?id=  -> borra la cuenta (y en cascada sus gastos)
//    HEAD / OPTIONS -> soportados (OPTIONS lo responde db.php)
//
//  Respuestas con la forma { ok, data, message, error }.
// ============================================================

require __DIR__ . '/db.php';

$method = $_SERVER['REQUEST_METHOD'];

function body(): array {
    $d = json_decode(file_get_contents('php://input'), true);
    return is_array($d) ? $d : [];
}
function respond(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload);
    exit;
}
// Devuelve el usuario SIN el hash de contraseña
function findUser(PDO $pdo, int $id): ?array {
    $st = $pdo->prepare(
        'SELECT id, email, first_name, last_name, phone, address, twitter, facebook, gplus, created_at
         FROM users WHERE id = ? LIMIT 1'
    );
    $st->execute([$id]);
    $r = $st->fetch();
    if (!$r) return null;
    $r['id'] = (int) $r['id'];
    return $r;
}

switch ($method) {

    // ---------- GET / HEAD ----------
    case 'GET':
    case 'HEAD':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);

        $user = findUser($pdo, $id);
        if (!$user) {
            if ($method === 'HEAD') { http_response_code(404); exit; }
            respond(404, ['ok' => false, 'error' => 'Usuario no encontrado']);
        }
        if ($method === 'HEAD') { http_response_code(200); exit; }
        respond(200, ['ok' => true, 'data' => $user]);

    // ---------- PUT / PATCH : actualizar ----------
    case 'PUT':
    case 'PATCH':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);
        if (!findUser($pdo, $id)) respond(404, ['ok' => false, 'error' => 'Usuario no encontrado']);

        $in        = body();
        $firstName = trim($in['first_name'] ?? '');
        $lastName  = trim($in['last_name'] ?? '');
        $phone     = trim($in['phone'] ?? '');
        $address   = trim($in['address'] ?? '');
        $email     = trim($in['email'] ?? '');
        $password  = (string) ($in['password'] ?? '');

        if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            respond(422, ['ok' => false, 'error' => 'Correo inválido']);
        }

        // Campos base
        $sql    = 'UPDATE users SET first_name = ?, last_name = ?, phone = ?, address = ?, email = ?';
        $params = [
            $firstName !== '' ? $firstName : null,
            $lastName  !== '' ? $lastName  : null,
            $phone     !== '' ? $phone     : null,
            $address   !== '' ? $address   : null,
            $email,
        ];

        // Contraseña: solo se cambia si viene una nueva
        if ($password !== '') {
            if (strlen($password) < 6) {
                respond(422, ['ok' => false, 'error' => 'La contraseña debe tener al menos 6 caracteres']);
            }
            $sql .= ', password_hash = ?';
            $params[] = password_hash($password, PASSWORD_DEFAULT);
        }

        $sql .= ' WHERE id = ?';
        $params[] = $id;

        try {
            $st = $pdo->prepare($sql);
            $st->execute($params);
        } catch (PDOException $e) {
            // 23000 = correo duplicado (índice único en email)
            respond(409, ['ok' => false, 'error' => 'El correo ya está en uso']);
        }

        respond(200, ['ok' => true, 'message' => 'Perfil actualizado', 'data' => findUser($pdo, $id)]);

    // ---------- DELETE : borrar cuenta ----------
    case 'DELETE':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);
        if (!findUser($pdo, $id)) respond(404, ['ok' => false, 'error' => 'Usuario no encontrado']);

        // Borra el usuario; sus gastos se van en cascada (FK ON DELETE CASCADE)
        $st = $pdo->prepare('DELETE FROM users WHERE id = ?');
        $st->execute([$id]);

        respond(200, ['ok' => true, 'message' => 'Cuenta eliminada', 'data' => ['id' => $id]]);

    // ---------- Otros métodos ----------
    default:
        header('Allow: GET, PUT, PATCH, DELETE, OPTIONS, HEAD');
        respond(405, ['ok' => false, 'error' => 'Método no permitido']);
}
