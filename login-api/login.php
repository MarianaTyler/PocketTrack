<?php
// ============================================================
//  login.php - verifica credenciales y da acceso
//  Recibe JSON por POST y devuelve JSON.
// ============================================================

require __DIR__ . '/db.php';

$data = json_decode(file_get_contents('php://input'), true);

$email    = trim($data['email'] ?? '');
$password = $data['password'] ?? '';

if ($email === '' || $password === '') {
    http_response_code(422);
    echo json_encode(['ok' => false, 'error' => 'El email y la contraseña son obligatorios']);
    exit;
}

// Buscar al usuario por email
$stmt = $pdo->prepare('SELECT id, email, password_hash, first_name, last_name
                       FROM users WHERE email = ? LIMIT 1');
$stmt->execute([$email]);
$user = $stmt->fetch();

// Comprobar que existe Y que la contraseña coincide con el hash guardado.
// Se usa el mismo mensaje para ambos casos por seguridad
// (no revelar si el email existe o no).
if (!$user || !password_verify($password, $user['password_hash'])) {
    http_response_code(401);
    echo json_encode(['ok' => false, 'error' => 'Credenciales incorrectas']);
    exit;
}

// No devolver nunca el hash al cliente
unset($user['password_hash']);

echo json_encode([
    'ok'      => true,
    'message' => 'Acceso concedido',
    'user'    => $user,
]);
