<?php
// ============================================================
//  db.php - conexión a MySQL + cabeceras comunes
//  Se incluye (require) al inicio de cada endpoint.
// ============================================================

// --- CORS: permite que Ionic (localhost:8100) llame a la API (localhost) ---
header('Access-Control-Allow-Origin: *');            // en producción: pon tu dominio, no *
header('Access-Control-Allow-Methods: GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
header('Access-Control-Allow-Headers: Content-Type');
header('Content-Type: application/json; charset=utf-8');

// El navegador manda una petición OPTIONS de "preflight" antes del POST.
// Se responde aquí mismo, sin tocar la base de datos.
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

// --- Datos de conexión (valores por defecto de XAMPP) ---
$host    = '127.0.0.1';
$port    = '3307';
$db      = 'login_app';
$user    = 'root';
$pass    = '';           // XAMPP normalmente no tiene contraseña para root
$charset = 'utf8mb4';

$dsn = "mysql:host=$host;port=$port;dbname=$db;charset=$charset";

$options = [
    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,   // lanza excepciones en error
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,          // resultados como arrays asociativos
    PDO::ATTR_EMULATE_PREPARES   => false,                    // prepared statements reales
];

try {
    $pdo = new PDO($dsn, $user, $pass, $options);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'Error de conexión a la base de datos']);
    exit;
}
