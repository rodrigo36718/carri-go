const pool = require('./bd');

async function crearSolicitud(datos) {
  // Evitar otra solicitud pendiente del mismo usuario
  const pendiente = await pool.query(
    `SELECT id FROM solicitudes_rol
     WHERE usuario_id = $1 AND estado = 'pendiente'
     LIMIT 1`,
    [datos.usuario_id]
  );
  if (pendiente.rows[0]) {
    const err = new Error('Ya tenés una solicitud pendiente');
    err.code = 'PENDIENTE';
    throw err;
  }

  const query = `
    INSERT INTO solicitudes_rol (
      usuario_id, rol_solicitado, telefono, documento,
      nombre_negocio, direccion_negocio, descripcion_negocio,
      vehiculo, zona, capacidad, modalidades, estado
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'pendiente')
    RETURNING *
  `;
  const values = [
    datos.usuario_id,
    datos.rol_solicitado,
    datos.telefono || null,
    datos.documento || null,
    datos.nombre_negocio || null,
    datos.direccion_negocio || null,
    datos.descripcion_negocio || null,
    datos.vehiculo || null,
    datos.zona || null,
    datos.capacidad || null,
    datos.modalidades || null,
  ];
  const result = await pool.query(query, values);
  return result.rows[0];
}

async function getPendientes() {
  const result = await pool.query(`
    SELECT s.*, u.nombre, u.apellido, u.email
    FROM solicitudes_rol s
    JOIN usuarios u ON u.id = s.usuario_id
    WHERE s.estado = 'pendiente'
    ORDER BY s.created_at ASC
  `);
  return result.rows;
}

async function getByUsuario(usuarioId) {
  const result = await pool.query(
    `SELECT * FROM solicitudes_rol
     WHERE usuario_id = $1
     ORDER BY created_at DESC`,
    [usuarioId]
  );
  return result.rows;
}

async function aprobar(id) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const sol = await client.query(
      `SELECT * FROM solicitudes_rol WHERE id = $1 AND estado = 'pendiente'`,
      [id]
    );
    if (!sol.rows[0]) {
      throw new Error('Solicitud no encontrada o ya procesada');
    }

    const s = sol.rows[0];

    await client.query(
      `UPDATE usuarios SET rol = $1 WHERE id = $2`,
      [s.rol_solicitado, s.usuario_id]
    );

    // Si es restaurante, crear fila en restaurantes si no existe
    if (s.rol_solicitado === 'restaurante') {
      await client.query(
        `INSERT INTO restaurantes (usuario_id, nombre, descripcion, telefono, direccion)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (usuario_id) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           descripcion = EXCLUDED.descripcion,
           telefono = EXCLUDED.telefono,
           direccion = EXCLUDED.direccion`,
        [
          s.usuario_id,
          s.nombre_negocio || 'Mi restaurante',
          s.descripcion_negocio,
          s.telefono,
          s.direccion_negocio,
        ]
      );
    }

    // Si es repartidor, actualizar modalidades si vienen
    if (s.rol_solicitado === 'repartidor' && s.modalidades) {
      const mods = s.modalidades.split(',');
      await client.query(
        `UPDATE usuarios SET
           modalidad_delivery = $2,
           modalidad_encargos = $3
         WHERE id = $1`,
        [
          s.usuario_id,
          mods.includes('delivery'),
          mods.includes('encargos'),
        ]
      );
    }

    const updated = await client.query(
      `UPDATE solicitudes_rol
       SET estado = 'aprobado', updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id]
    );

    await client.query('COMMIT');
    return updated.rows[0];
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function rechazar(id, motivo) {
  const result = await pool.query(
    `UPDATE solicitudes_rol
     SET estado = 'rechazado',
         motivo_rechazo = $2,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND estado = 'pendiente'
     RETURNING *`,
    [id, motivo || null]
  );
  return result.rows[0];
}

module.exports = {
  crearSolicitud,
  getPendientes,
  getByUsuario,
  aprobar,
  rechazar,
};