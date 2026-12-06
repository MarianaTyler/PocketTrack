<?php
// ============================================================
//  register.php - crea un usuario nuevo
//  Recibe JSON por POST y devuelve JSON.
// ============================================================

require __DIR__ . '/db.php';

// Leer el cuerpo JSON de la petición
$data = json_decode(file_get_contents('php://input'), true);

if (!is_array($data)) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'Formato de datos inválido']);
    exit;
}

// Campos obligatorios
$email    = trim($data['email'] ?? '');
$password = $data['password'] ?? '';

// Campos opcionales
$firstName = trim($data['first_name'] ?? '');
$lastName  = trim($data['last_name'] ?? '');
$phone     = trim($data['phone'] ?? '');
$address   = trim($data['address'] ?? '');
$twitter   = trim($data['twitter'] ?? '');
$facebook  = trim($data['facebook'] ?? '');
$gplus     = trim($data['gplus'] ?? '');

// --- Validaciones ---
if ($email === '' || $password === '') {
    http_response_code(422);
    echo json_encode(['ok' => false, 'error' => 'El email y la contraseña son obligatorios']);
    exit;
}
if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
    http_response_code(422);
    echo json_encode(['ok' => false, 'error' => 'El email no es válido']);
    exit;
}
if (strlen($password) < 6) {
    http_response_code(422);
    echo json_encode(['ok' => false, 'error' => 'La contraseña debe tener al menos 6 caracteres']);
    exit;
}

// --- Hash de la contraseña (nunca se guarda en texto plano) ---
$hash = password_hash($password, PASSWORD_DEFAULT);

// --- Insertar ---
try {
    $sql = 'INSERT INTO users
              (email, password_hash, first_name, last_name, phone, address, twitter, facebook, gplus)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
    $stmt = $pdo->prepare($sql);
    $stmt->execute([$email, $hash, $firstName, $lastName, $phone, $address, $twitter, $facebook, $gplus]);

    echo json_encode([
        'ok'      => true,
        'message' => 'Usuario registrado correctamente',
        'id'      => $pdo->lastInsertId(),
    ]);
} catch (PDOException $e) {
    // Código 23000 = violación de restricción UNIQUE (email repetido)
    if ($e->getCode() === '23000') {
        http_response_code(409);
        echo json_encode(['ok' => false, 'error' => 'Ese email ya está registrado']);
    } else {
        http_response_code(500);
        echo json_encode(['ok' => false, 'error' => 'No se pudo registrar el usuario']);
    }
}
