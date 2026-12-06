-- ============================================================
--  geolocalizacion.sql
--  Agrega la ubicación de cada gasto a la tabla `expenses`.
--
--  Cómo usarlo: phpMyAdmin -> base login_app -> pestaña SQL ->
--  pega esto y presiona "Continuar". Solo se corre UNA vez.
--
--  DECIMAL(9,6) guarda 6 decimales (~11 cm de precisión), más que
--  suficiente para la ubicación de un gasto. Las columnas aceptan
--  NULL porque los gastos anteriores, o los que se guardan sin
--  permiso de ubicación, no tienen coordenadas.
-- ============================================================

ALTER TABLE expenses
  ADD COLUMN latitude  DECIMAL(9,6) NULL DEFAULT NULL AFTER date,
  ADD COLUMN longitude DECIMAL(9,6) NULL DEFAULT NULL AFTER latitude;

-- Índice para filtrar rápido los gastos que sí tienen ubicación
CREATE INDEX idx_expenses_user_location ON expenses (user_id, latitude, longitude);

-- Comprobación: deben aparecer las dos columnas nuevas
SHOW COLUMNS FROM expenses LIKE '%itude';
