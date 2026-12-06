<?php
// ============================================================
//  expenses.php - CRUD completo de gastos
//
//  Un solo endpoint que responde según el método HTTP:
//    GET     -> listar (?user_id=) o ver uno (?id=)
//    POST    -> crear
//    PUT     -> reemplazar por completo (?id=)
//    PATCH   -> actualizar parcialmente (?id=)
//    DELETE  -> borrar (?id=)
//    HEAD    -> como GET pero sin cuerpo (solo el estado HTTP)
//    OPTIONS -> lo responde db.php (preflight de CORS)
//
//  Geolocalización: cada gasto puede llevar latitude y longitude
//  (opcionales). Requiere haber corrido geolocalizacion.sql.
//
//  Todas las respuestas usan la forma { ok, data, message, error },
//  que coincide con la interface ApiResponse<T> del frontend.
// ============================================================

require __DIR__ . '/db.php';

// Métodos de pago válidos (mismos valores que el ENUM de la BD)
const ALLOWED_PAYMENTS = ['efectivo', 'tarjeta', 'transferencia', 'otro'];

$method = $_SERVER['REQUEST_METHOD'];

// ------------------------------------------------------------
//  Helpers
// ------------------------------------------------------------

// Lee y decodifica el cuerpo JSON de la petición
function body(): array {
    $data = json_decode(file_get_contents('php://input'), true);
    return is_array($data) ? $data : [];
}

// Envía una respuesta JSON con su código de estado y termina
function respond(int $status, array $payload): void {
    http_response_code($status);
    echo json_encode($payload);
    exit;
}

// Ajusta los tipos de una fila para que casen con la interface TS
// (PDO suele devolver los números como texto).
function formatExpense(array $r): array {
    return [
        'id'             => (int) $r['id'],
        'user_id'        => (int) $r['user_id'],
        'category_id'    => (int) $r['category_id'],
        'description'    => $r['description'],
        'amount'         => (float) $r['amount'],
        'note'           => $r['note'],
        'payment_method' => $r['payment_method'],
        'date'           => $r['date'],
        'created_at'     => $r['created_at'],
        // Ubicación (null si el gasto se guardó sin coordenadas)
        'latitude'       => isset($r['latitude'])  ? (float) $r['latitude']  : null,
        'longitude'      => isset($r['longitude']) ? (float) $r['longitude'] : null,
    ];
}

// ------------------------------------------------------------
//  Geolocalización
//  Lee latitude/longitude del cuerpo. Ambas son opcionales, pero
//  deben venir juntas y dentro del rango válido:
//    latitud  -90 .. 90   ·   longitud  -180 .. 180
//  Devuelve [lat, lng] (o [null, null]) o un string con el error.
// ------------------------------------------------------------
function readLocation(array $in) {
    $hasLat = array_key_exists('latitude', $in)  && $in['latitude']  !== null && $in['latitude']  !== '';
    $hasLng = array_key_exists('longitude', $in) && $in['longitude'] !== null && $in['longitude'] !== '';

    if (!$hasLat && !$hasLng) return [null, null];
    if ($hasLat !== $hasLng)  return 'La latitud y la longitud deben enviarse juntas';
    if (!is_numeric($in['latitude']) || !is_numeric($in['longitude']))
        return 'La latitud y la longitud deben ser números';

    $lat = round((float) $in['latitude'], 6);
    $lng = round((float) $in['longitude'], 6);
    if ($lat < -90  || $lat > 90)   return 'La latitud debe estar entre -90 y 90';
    if ($lng < -180 || $lng > 180)  return 'La longitud debe estar entre -180 y 180';
    return [$lat, $lng];
}

// Busca un gasto por id (ya formateado) o devuelve null si no existe
function findExpense(PDO $pdo, int $id): ?array {
    $stmt = $pdo->prepare('SELECT * FROM expenses WHERE id = ? LIMIT 1');
    $stmt->execute([$id]);
    $row = $stmt->fetch();
    return $row ? formatExpense($row) : null;
}

// Valida un gasto completo. Devuelve el mensaje de error o null si todo bien.
function validateExpense($userId, $categoryId, $description, $amount, $payment, $date): ?string {
    if ($userId <= 0)                                        return 'user_id es obligatorio';
    if ($categoryId <= 0)                                    return 'category_id es obligatorio';
    if ($description === '')                                 return 'La descripción es obligatoria';
    if (!is_numeric($amount) || (float) $amount <= 0)        return 'El monto debe ser un número mayor a 0';
    if (!in_array($payment, ALLOWED_PAYMENTS, true))         return 'Método de pago inválido';
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $date)) return 'La fecha debe tener formato YYYY-MM-DD';
    return null;
}

// ------------------------------------------------------------
//  Enrutado por método HTTP
// ------------------------------------------------------------

switch ($method) {

    // ---------- GET / HEAD : leer ----------
    case 'GET':
    case 'HEAD':
        $id     = isset($_GET['id'])      ? (int) $_GET['id']      : null;
        $userId = isset($_GET['user_id']) ? (int) $_GET['user_id'] : null;

        // Un solo gasto por id
        if ($id !== null) {
            $expense = findExpense($pdo, $id);
            if (!$expense) {
                if ($method === 'HEAD') { http_response_code(404); exit; }
                respond(404, ['ok' => false, 'error' => 'Gasto no encontrado']);
            }
            if ($method === 'HEAD') { http_response_code(200); exit; }
            respond(200, ['ok' => true, 'data' => $expense]);
        }

        // Lista completa (filtrada por usuario si se manda ?user_id=)
        if ($userId !== null) {
            $stmt = $pdo->prepare('SELECT * FROM expenses WHERE user_id = ? ORDER BY date DESC, id DESC');
            $stmt->execute([$userId]);
        } else {
            $stmt = $pdo->query('SELECT * FROM expenses ORDER BY date DESC, id DESC');
        }
        $rows = array_map('formatExpense', $stmt->fetchAll());

        if ($method === 'HEAD') { http_response_code(200); exit; }
        respond(200, ['ok' => true, 'data' => $rows]);

    // ---------- POST : crear ----------
    case 'POST':
        $in = body();

        $userId      = (int) ($in['user_id'] ?? 0);
        $categoryId  = (int) ($in['category_id'] ?? 0);
        $description = trim($in['description'] ?? '');
        $amount      = $in['amount'] ?? null;
        $payment     = $in['payment_method'] ?? 'efectivo';
        $date        = trim($in['date'] ?? '');
        $note        = isset($in['note']) ? trim((string) $in['note']) : null;

        $error = validateExpense($userId, $categoryId, $description, $amount, $payment, $date);
        if ($error) respond(422, ['ok' => false, 'error' => $error]);

        $location = readLocation($in);
        if (is_string($location)) respond(422, ['ok' => false, 'error' => $location]);
        [$lat, $lng] = $location;

        try {
            $stmt = $pdo->prepare(
                'INSERT INTO expenses (user_id, category_id, description, amount, note, payment_method, date, latitude, longitude)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
            );
            $stmt->execute([
                $userId, $categoryId, $description, (float) $amount,
                ($note === '' ? null : $note), $payment, $date, $lat, $lng,
            ]);
        } catch (PDOException $e) {
            // 23000 = falla de llave foránea (usuario o categoría inexistente)
            respond(409, ['ok' => false, 'error' => 'El usuario o la categoría no existen']);
        }

        respond(201, [
            'ok'      => true,
            'message' => 'Gasto creado',
            'data'    => findExpense($pdo, (int) $pdo->lastInsertId()),
        ]);

    // ---------- PUT : reemplazo completo ----------
    case 'PUT':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);
        if (!findExpense($pdo, $id)) respond(404, ['ok' => false, 'error' => 'Gasto no encontrado']);

        $in = body();
        $userId      = (int) ($in['user_id'] ?? 0);
        $categoryId  = (int) ($in['category_id'] ?? 0);
        $description = trim($in['description'] ?? '');
        $amount      = $in['amount'] ?? null;
        $payment     = $in['payment_method'] ?? '';
        $date        = trim($in['date'] ?? '');
        $note        = isset($in['note']) ? trim((string) $in['note']) : null;

        // PUT reemplaza TODO el recurso: se exigen todos los campos
        $error = validateExpense($userId, $categoryId, $description, $amount, $payment, $date);
        if ($error) respond(422, ['ok' => false, 'error' => $error]);

        // La ubicación es opcional: si no viene, se conserva la que ya tenía
        $current  = findExpense($pdo, $id);
        $location = (array_key_exists('latitude', $in) || array_key_exists('longitude', $in))
            ? readLocation($in)
            : [$current['latitude'], $current['longitude']];
        if (is_string($location)) respond(422, ['ok' => false, 'error' => $location]);
        [$lat, $lng] = $location;

        try {
            $stmt = $pdo->prepare(
                'UPDATE expenses
                    SET user_id=?, category_id=?, description=?, amount=?, note=?, payment_method=?, date=?,
                        latitude=?, longitude=?
                  WHERE id=?'
            );
            $stmt->execute([
                $userId, $categoryId, $description, (float) $amount,
                ($note === '' ? null : $note), $payment, $date, $lat, $lng, $id,
            ]);
        } catch (PDOException $e) {
            respond(409, ['ok' => false, 'error' => 'El usuario o la categoría no existen']);
        }

        respond(200, ['ok' => true, 'message' => 'Gasto actualizado', 'data' => findExpense($pdo, $id)]);

    // ---------- PATCH : actualización parcial ----------
    case 'PATCH':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);
        if (!findExpense($pdo, $id)) respond(404, ['ok' => false, 'error' => 'Gasto no encontrado']);

        $in = body();
        if (!$in) respond(422, ['ok' => false, 'error' => 'No enviaste campos para actualizar']);

        // Solo se tocan los campos que SÍ vengan en el cuerpo
        $sets   = [];
        $params = [];

        if (array_key_exists('user_id', $in)) {
            $v = (int) $in['user_id'];
            if ($v <= 0) respond(422, ['ok' => false, 'error' => 'user_id inválido']);
            $sets[] = 'user_id = ?'; $params[] = $v;
        }
        if (array_key_exists('category_id', $in)) {
            $v = (int) $in['category_id'];
            if ($v <= 0) respond(422, ['ok' => false, 'error' => 'category_id inválido']);
            $sets[] = 'category_id = ?'; $params[] = $v;
        }
        if (array_key_exists('description', $in)) {
            $v = trim((string) $in['description']);
            if ($v === '') respond(422, ['ok' => false, 'error' => 'La descripción no puede quedar vacía']);
            $sets[] = 'description = ?'; $params[] = $v;
        }
        if (array_key_exists('amount', $in)) {
            if (!is_numeric($in['amount']) || (float) $in['amount'] <= 0)
                respond(422, ['ok' => false, 'error' => 'El monto debe ser un número mayor a 0']);
            $sets[] = 'amount = ?'; $params[] = (float) $in['amount'];
        }
        if (array_key_exists('note', $in)) {
            $v = $in['note'] === null ? null : trim((string) $in['note']);
            $sets[] = 'note = ?'; $params[] = ($v === '' ? null : $v);
        }
        if (array_key_exists('payment_method', $in)) {
            if (!in_array($in['payment_method'], ALLOWED_PAYMENTS, true))
                respond(422, ['ok' => false, 'error' => 'Método de pago inválido']);
            $sets[] = 'payment_method = ?'; $params[] = $in['payment_method'];
        }
        if (array_key_exists('date', $in)) {
            if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', (string) $in['date']))
                respond(422, ['ok' => false, 'error' => 'La fecha debe tener formato YYYY-MM-DD']);
            $sets[] = 'date = ?'; $params[] = $in['date'];
        }

        if (array_key_exists('latitude', $in) || array_key_exists('longitude', $in)) {
            $location = readLocation($in);
            if (is_string($location)) respond(422, ['ok' => false, 'error' => $location]);
            $sets[] = 'latitude = ?';  $params[] = $location[0];
            $sets[] = 'longitude = ?'; $params[] = $location[1];
        }

        if (!$sets) respond(422, ['ok' => false, 'error' => 'Ningún campo válido para actualizar']);

        $params[] = $id;
        try {
            $stmt = $pdo->prepare('UPDATE expenses SET ' . implode(', ', $sets) . ' WHERE id = ?');
            $stmt->execute($params);
        } catch (PDOException $e) {
            respond(409, ['ok' => false, 'error' => 'El usuario o la categoría no existen']);
        }

        respond(200, ['ok' => true, 'message' => 'Gasto actualizado', 'data' => findExpense($pdo, $id)]);

    // ---------- DELETE : borrar ----------
    case 'DELETE':
        $id = isset($_GET['id']) ? (int) $_GET['id'] : 0;
        if ($id <= 0) respond(422, ['ok' => false, 'error' => 'Falta ?id= en la URL']);
        if (!findExpense($pdo, $id)) respond(404, ['ok' => false, 'error' => 'Gasto no encontrado']);

        $stmt = $pdo->prepare('DELETE FROM expenses WHERE id = ?');
        $stmt->execute([$id]);

        respond(200, ['ok' => true, 'message' => 'Gasto eliminado', 'data' => ['id' => $id]]);

    // ---------- Cualquier otro método ----------
    default:
        header('Allow: GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
        respond(405, ['ok' => false, 'error' => 'Método no permitido']);
}
