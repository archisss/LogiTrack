import pg from 'pg';
import crypto from 'crypto';
import type { Provider, Client, CatalogConcept, Order, OrderStatus, ServiceLocation, AppUser, Role } from '../types.ts';

const { Pool } = pg;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export interface DbStatus {
  connected: boolean;
  type: string;
  version?: string;
  database?: string;
  host?: string;
  error?: string;
}

const DATABASE_URL = process.env.DATABASE_URL || 'postgres://postgres:iCAJY8QYtJOAe9hawjT8UEqP1ir6dGTPTfAiPQgHrjUXWb00E7ckgQdoW2Ugr6gH@167.86.69.219:15432/postgres';

export const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

let dbStatus: DbStatus = {
  connected: false,
  type: 'PostgreSQL 18',
};

export async function getDbStatus(): Promise<DbStatus> {
  try {
    const res = await pool.query('SELECT version(), current_database() as db;');
    dbStatus = {
      connected: true,
      type: 'PostgreSQL 18',
      version: res.rows[0]?.version,
      database: res.rows[0]?.db,
      host: '167.86.69.219:15432 (Coolify)',
    };
  } catch (err: any) {
    dbStatus = {
      connected: false,
      type: 'PostgreSQL 18',
      error: err.message,
    };
  }
  return dbStatus;
}

export interface SeedUser {
  id: string;
  nombre: string;
  email: string;
  password: string;
  role: Role;
  entityId?: string | null;
  activo?: boolean;
}

export async function initDatabase(initialSeed: {
  providers: Provider[];
  clients: Client[];
  catalogConcepts: CatalogConcept[];
  serviceLocations: ServiceLocation[];
  orders: Order[];
  users?: SeedUser[];
}): Promise<void> {
  console.log('[DB] Inicializando tablas en PostgreSQL...');

  const client = await pool.connect();
  try {
    // 1. Providers table
    await client.query(`
      CREATE TABLE IF NOT EXISTS providers (
        id VARCHAR(100) PRIMARY KEY,
        nombre VARCHAR(255) NOT NULL,
        rfc VARCHAR(50) NOT NULL UNIQUE,
        activo BOOLEAN NOT NULL DEFAULT true,
        telefono VARCHAR(100) DEFAULT '',
        email VARCHAR(255) DEFAULT '',
        direccion JSONB,
        autorizacion_documento JSONB,
        autorizaciones_documentos JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await client.query(
      "ALTER TABLE providers ADD COLUMN IF NOT EXISTS autorizaciones_documentos JSONB NOT NULL DEFAULT '[]'::jsonb;"
    );

    // 2. Clients table
    await client.query(`
      CREATE TABLE IF NOT EXISTS clients (
        id VARCHAR(100) PRIMARY KEY,
        nombre VARCHAR(255) NOT NULL,
        rfc VARCHAR(50) NOT NULL,
        email VARCHAR(255) DEFAULT '',
        telefono VARCHAR(100) DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 3. Catalog concepts table
    await client.query(`
      CREATE TABLE IF NOT EXISTS catalog_concepts (
        id VARCHAR(100) PRIMARY KEY,
        item VARCHAR(100) DEFAULT '',
        unidad VARCHAR(50) NOT NULL DEFAULT 'ST',
        descripcion TEXT NOT NULL,
        precio_unitario NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 4. Service locations (CEDIs) table
    await client.query(`
      CREATE TABLE IF NOT EXISTS service_locations (
        id VARCHAR(100) PRIMARY KEY,
        division VARCHAR(100) NOT NULL,
        cedi VARCHAR(150) NOT NULL,
        direccion JSONB NOT NULL,
        activo BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 5. Orders table
    await client.query(`
      CREATE TABLE IF NOT EXISTS orders (
        id VARCHAR(100) PRIMARY KEY,
        numero_pedido VARCHAR(100),
        folio VARCHAR(100) NOT NULL UNIQUE,
        cliente_id VARCHAR(100) NOT NULL REFERENCES clients(id),
        cliente_nombre VARCHAR(255) NOT NULL,
        proveedor_id VARCHAR(100) REFERENCES providers(id) ON DELETE SET NULL,
        proveedor_nombre VARCHAR(255),
        fecha_orden TIMESTAMPTZ NOT NULL,
        solicito_nombre TEXT,
        solicito_telefono TEXT,
        ubicacion_servicio JSONB,
        conceptos JSONB NOT NULL DEFAULT '[]'::jsonb,
        subtotal_cliente NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
        costo_total_cliente NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
        costo_proveedor NUMERIC(14, 2),
        utilidad_estimada NUMERIC(14, 2),
        estado VARCHAR(50) NOT NULL DEFAULT 'CREADO',
        numero_recepcion VARCHAR(100),
        recepcion_registrada_por VARCHAR(255),
        numero_facturacion VARCHAR(100),
        facturacion_registrada_por VARCHAR(255),
        facturacion_pendiente VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        assigned_at TIMESTAMPTZ,
        started_at TIMESTAMPTZ,
        reception_recorded_at TIMESTAMPTZ,
        manifest_uploaded_at TIMESTAMPTZ,
        manifest_reviewed_at TIMESTAMPTZ,
        invoiced_at TIMESTAMPTZ,
        finalized_at TIMESTAMPTZ,
        manifiestos JSONB NOT NULL DEFAULT '[]'::jsonb,
        manifiesto_actual JSONB,
        historial JSONB NOT NULL DEFAULT '[]'::jsonb
      );
    `);

    // Ensure columns exist for existing tables
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS numero_pedido VARCHAR(100);');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS ubicacion_servicio JSONB;');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS solicito_nombre TEXT;');
    await client.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS solicito_telefono TEXT;');

    // 6. Users table
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(100) PRIMARY KEY,
        nombre VARCHAR(255) NOT NULL,
        email VARCHAR(255) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(30) NOT NULL,
        entity_id VARCHAR(100),
        activo BOOLEAN NOT NULL DEFAULT true,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    // 7. User sessions table
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        token VARCHAR(128) PRIMARY KEY,
        user_id VARCHAR(100) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    console.log('[DB] Tablas verificadas exitosamente.');

    // Seed providers if empty
    const provCountRes = await client.query('SELECT COUNT(*) FROM providers;');
    if (parseInt(provCountRes.rows[0].count, 10) === 0) {
      console.log('[DB] Sembrando transportistas iniciales...');
      for (const p of initialSeed.providers) {
        const docs = p.autorizacionesDocumentos?.length
          ? p.autorizacionesDocumentos
          : p.autorizacionDocumento
          ? [p.autorizacionDocumento]
          : [];
        await client.query(
          `INSERT INTO providers (id, nombre, rfc, activo, telefono, email, direccion, autorizacion_documento, autorizaciones_documentos)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO NOTHING;`,
          [
            p.id,
            p.nombre,
            p.rfc,
            p.activo,
            p.telefono || '',
            p.email || '',
            JSON.stringify(p.direccion || null),
            JSON.stringify(docs[0] || null),
            JSON.stringify(docs),
          ]
        );
      }
    }

    // Seed clients if empty
    const clientCountRes = await client.query('SELECT COUNT(*) FROM clients;');
    if (parseInt(clientCountRes.rows[0].count, 10) === 0) {
      console.log('[DB] Sembrando clientes iniciales...');
      for (const c of initialSeed.clients) {
        await client.query(
          `INSERT INTO clients (id, nombre, rfc, email, telefono)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING;`,
          [c.id, c.nombre, c.rfc, c.email || '', c.telefono || '']
        );
      }
    }

    // Seed catalog concepts if empty
    const catCountRes = await client.query('SELECT COUNT(*) FROM catalog_concepts;');
    if (parseInt(catCountRes.rows[0].count, 10) === 0) {
      console.log('[DB] Sembrando conceptos de catálogo...');
      for (const cat of initialSeed.catalogConcepts) {
        await client.query(
          `INSERT INTO catalog_concepts (id, item, unidad, descripcion, precio_unitario)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING;`,
          [cat.id, cat.item || '', cat.unidad, cat.descripcion, cat.precioUnitario]
        );
      }
    }

    // Seed service locations (CEDIs) if empty
    const locCountRes = await client.query('SELECT COUNT(*) FROM service_locations;');
    if (parseInt(locCountRes.rows[0].count, 10) === 0 && initialSeed.serviceLocations?.length > 0) {
      console.log('[DB] Sembrando catálogo de ubicaciones / CEDIs...');
      for (const loc of initialSeed.serviceLocations) {
        await client.query(
          `INSERT INTO service_locations (id, division, cedi, direccion, activo)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO NOTHING;`,
          [loc.id, loc.division, loc.cedi, JSON.stringify(loc.direccion), loc.activo ?? true]
        );
      }
    }

    // Seed orders if empty
    const orderCountRes = await client.query('SELECT COUNT(*) FROM orders;');
    if (parseInt(orderCountRes.rows[0].count, 10) === 0) {
      console.log('[DB] Sembrando órdenes benchmark iniciales...');
      for (const ord of initialSeed.orders) {
        await client.query(
          `INSERT INTO orders (
            id, folio, cliente_id, cliente_nombre, proveedor_id, proveedor_nombre,
            fecha_orden, conceptos, subtotal_cliente, costo_total_cliente, costo_proveedor,
            utilidad_estimada, estado, numero_recepcion, recepcion_registrada_por,
            numero_facturacion, facturacion_registrada_por, facturacion_pendiente,
            created_at, assigned_at, started_at, reception_recorded_at,
            manifest_uploaded_at, manifest_reviewed_at, invoiced_at, finalized_at,
            manifiestos, manifiesto_actual, historial
          ) VALUES (
            $1, $2, $3, $4, $5, $6,
            $7, $8, $9, $10, $11,
            $12, $13, $14, $15,
            $16, $17, $18,
            $19, $20, $21, $22,
            $23, $24, $25, $26,
            $27, $28, $29
          ) ON CONFLICT (id) DO NOTHING;`,
          [
            ord.id,
            ord.folio,
            ord.clienteId,
            ord.clienteNombre,
            ord.proveedorId || null,
            ord.proveedorNombre || null,
            ord.fechaOrden,
            JSON.stringify(ord.conceptos || []),
            ord.subtotalCliente,
            ord.costoTotalCliente,
            ord.costoProveedor ?? null,
            ord.utilidadEstimada ?? null,
            ord.estado,
            ord.numeroRecepcion || null,
            ord.recepcionRegistradaPor || null,
            ord.numeroFacturacion || null,
            ord.facturacionRegistradaPor || null,
            ord.facturacionPendiente || null,
            ord.createdAt,
            ord.assignedAt || null,
            ord.startedAt || null,
            ord.receptionRecordedAt || null,
            ord.manifestUploadedAt || null,
            ord.manifestReviewedAt || null,
            ord.invoicedAt || null,
            ord.finalizedAt || null,
            JSON.stringify(ord.manifiestos || []),
            JSON.stringify(ord.manifiestoActual || null),
            JSON.stringify(ord.historial || []),
          ]
        );
      }
    }

    // Seed users if empty
    const userCountRes = await client.query('SELECT COUNT(*) FROM users;');
    if (parseInt(userCountRes.rows[0].count, 10) === 0 && initialSeed.users?.length) {
      console.log('[DB] Sembrando usuarios iniciales del sistema...');
      for (const u of initialSeed.users) {
        await client.query(
          `INSERT INTO users (id, nombre, email, password_hash, role, entity_id, activo)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (email) DO NOTHING;`,
          [
            u.id,
            u.nombre,
            u.email.trim().toLowerCase(),
            hashPassword(u.password),
            u.role,
            u.entityId || null,
            u.activo !== false,
          ]
        );
      }
    }

    console.log('[DB] Base de datos PostgreSQL inicializada con éxito.');
  } finally {
    client.release();
  }
}

// Map database row to Provider object
function mapRowToProvider(row: any): Provider {
  const rawDocs = row.autorizaciones_documentos
    ? typeof row.autorizaciones_documentos === 'string'
      ? JSON.parse(row.autorizaciones_documentos)
      : row.autorizaciones_documentos
    : [];
  const legacyDoc = row.autorizacion_documento
    ? typeof row.autorizacion_documento === 'string'
      ? JSON.parse(row.autorizacion_documento)
      : row.autorizacion_documento
    : undefined;
  const docs = Array.isArray(rawDocs) && rawDocs.length > 0 ? rawDocs : legacyDoc ? [legacyDoc] : [];

  return {
    id: row.id,
    nombre: row.nombre,
    rfc: row.rfc,
    activo: Boolean(row.activo),
    telefono: row.telefono || '',
    email: row.email || '',
    direccion: row.direccion || undefined,
    autorizacionDocumento: docs[0] || undefined,
    autorizacionesDocumentos: docs,
  };
}

// Map database row to Client object
function mapRowToClient(row: any): Client {
  return {
    id: row.id,
    nombre: row.nombre,
    rfc: row.rfc,
    email: row.email || '',
    telefono: row.telefono || '',
  };
}

// Map database row to CatalogConcept object
function mapRowToCatalogConcept(row: any): CatalogConcept {
  return {
    id: row.id,
    item: row.item || '',
    unidad: row.unidad,
    descripcion: row.descripcion,
    precioUnitario: Number(row.precio_unitario) || 0,
  };
}

// Map database row to ServiceLocation object
function mapRowToServiceLocation(row: any): ServiceLocation {
  return {
    id: row.id,
    division: row.division,
    cedi: row.cedi,
    direccion: typeof row.direccion === 'string' ? JSON.parse(row.direccion) : (row.direccion || {
      calleNumero: '',
      ciudad: '',
      estado: '',
      codigoPostal: '',
    }),
    activo: Boolean(row.activo),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

// Map database row to Order object
function mapRowToOrder(row: any): Order {
  const parsedManifests: any[] = Array.isArray(row.manifiestos)
    ? row.manifiestos
    : JSON.parse(row.manifiestos || '[]');
  const parsedCurrent = row.manifiesto_actual
    ? typeof row.manifiesto_actual === 'object'
      ? row.manifiesto_actual
      : JSON.parse(row.manifiesto_actual)
    : null;

  const syncedManifests = parsedCurrent
    ? parsedManifests.map((m) =>
        m.version === parsedCurrent.version || (m.isCurrent && parsedCurrent.isCurrent)
          ? { ...m, ...parsedCurrent }
          : m
      )
    : parsedManifests;

  return {
    id: row.id,
    numeroPedido: row.numero_pedido || row.folio,
    folio: row.folio,
    clienteId: row.cliente_id,
    clienteNombre: row.cliente_nombre,
    proveedorId: row.proveedor_id || null,
    proveedorNombre: row.proveedor_nombre || null,
    fechaOrden: row.fecha_orden instanceof Date ? row.fecha_orden.toISOString() : row.fecha_orden,
    solicitoNombre: row.solicito_nombre || undefined,
    solicitoTelefono: row.solicito_telefono || undefined,
    ubicacionServicio: row.ubicacion_servicio
      ? (typeof row.ubicacion_servicio === 'string' ? JSON.parse(row.ubicacion_servicio) : row.ubicacion_servicio)
      : undefined,
    conceptos: Array.isArray(row.conceptos) ? row.conceptos : JSON.parse(row.conceptos || '[]'),
    subtotalCliente: Number(row.subtotal_cliente) || 0,
    costoTotalCliente: Number(row.costo_total_cliente) || 0,
    costoProveedor: row.costo_proveedor !== null && row.costo_proveedor !== undefined ? Number(row.costo_proveedor) : null,
    utilidadEstimada: row.utilidad_estimada !== null && row.utilidad_estimada !== undefined ? Number(row.utilidad_estimada) : null,
    estado: row.estado as OrderStatus,
    numeroRecepcion: row.numero_recepcion || null,
    recepcionRegistradaPor: row.recepcion_registrada_por || null,
    numeroFacturacion: row.numero_facturacion || null,
    facturacionRegistradaPor: row.facturacion_registrada_por || null,
    facturacionPendiente: row.facturacion_pendiente || null,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    assignedAt: row.assigned_at ? (row.assigned_at instanceof Date ? row.assigned_at.toISOString() : row.assigned_at) : null,
    startedAt: row.started_at ? (row.started_at instanceof Date ? row.started_at.toISOString() : row.started_at) : null,
    receptionRecordedAt: row.reception_recorded_at ? (row.reception_recorded_at instanceof Date ? row.reception_recorded_at.toISOString() : row.reception_recorded_at) : null,
    manifestUploadedAt: row.manifest_uploaded_at ? (row.manifest_uploaded_at instanceof Date ? row.manifest_uploaded_at.toISOString() : row.manifest_uploaded_at) : null,
    manifestReviewedAt: row.manifest_reviewed_at ? (row.manifest_reviewed_at instanceof Date ? row.manifest_reviewed_at.toISOString() : row.manifest_reviewed_at) : null,
    invoicedAt: row.invoiced_at ? (row.invoiced_at instanceof Date ? row.invoiced_at.toISOString() : row.invoiced_at) : null,
    finalizedAt: row.finalized_at ? (row.finalized_at instanceof Date ? row.finalized_at.toISOString() : row.finalized_at) : null,
    manifiestos: syncedManifests,
    manifiestoActual: parsedCurrent,
    historial: Array.isArray(row.historial) ? row.historial : JSON.parse(row.historial || '[]'),
  };
}

// --- PROVIDERS REPOSITORY ---
export async function dbGetProviders(): Promise<Provider[]> {
  const res = await pool.query('SELECT * FROM providers ORDER BY nombre ASC;');
  return res.rows.map(mapRowToProvider);
}

export async function dbGetProviderById(id: string): Promise<Provider | null> {
  const res = await pool.query('SELECT * FROM providers WHERE id = $1;', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToProvider(res.rows[0]);
}

export async function dbCreateProvider(provider: Provider): Promise<Provider> {
  const docs = provider.autorizacionesDocumentos?.length
    ? provider.autorizacionesDocumentos
    : provider.autorizacionDocumento
    ? [provider.autorizacionDocumento]
    : [];
  const normalized: Provider = {
    ...provider,
    autorizacionDocumento: docs[0] || undefined,
    autorizacionesDocumentos: docs,
  };

  await pool.query(
    `INSERT INTO providers (id, nombre, rfc, activo, telefono, email, direccion, autorizacion_documento, autorizaciones_documentos)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
    [
      normalized.id,
      normalized.nombre,
      normalized.rfc,
      normalized.activo,
      normalized.telefono || '',
      normalized.email || '',
      JSON.stringify(normalized.direccion || null),
      JSON.stringify(normalized.autorizacionDocumento || null),
      JSON.stringify(docs),
    ]
  );
  return normalized;
}

export async function dbUpdateProvider(id: string, updates: Partial<Provider>): Promise<Provider | null> {
  const existing = await dbGetProviderById(id);
  if (!existing) return null;

  let nextDocs = existing.autorizacionesDocumentos || (existing.autorizacionDocumento ? [existing.autorizacionDocumento] : []);
  if (updates.autorizacionesDocumentos !== undefined) {
    nextDocs = updates.autorizacionesDocumentos;
  } else if (updates.autorizacionDocumento !== undefined) {
    nextDocs = updates.autorizacionDocumento ? [updates.autorizacionDocumento] : [];
  }

  const merged: Provider = {
    ...existing,
    ...updates,
    direccion: updates.direccion !== undefined ? updates.direccion : existing.direccion,
    autorizacionDocumento: nextDocs[0] || undefined,
    autorizacionesDocumentos: nextDocs,
  };

  await pool.query(
    `UPDATE providers
     SET nombre = $1, rfc = $2, activo = $3, telefono = $4, email = $5,
         direccion = $6, autorizacion_documento = $7, autorizaciones_documentos = $8, updated_at = NOW()
     WHERE id = $9;`,
    [
      merged.nombre,
      merged.rfc,
      merged.activo,
      merged.telefono || '',
      merged.email || '',
      JSON.stringify(merged.direccion || null),
      JSON.stringify(merged.autorizacionDocumento || null),
      JSON.stringify(nextDocs),
      id,
    ]
  );

  return merged;
}

export async function dbDeleteProvider(id: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM providers WHERE id = $1;', [id]);
  return (res.rowCount ?? 0) > 0;
}

// --- CLIENTS REPOSITORY ---
export async function dbGetClients(): Promise<Client[]> {
  const res = await pool.query('SELECT * FROM clients ORDER BY nombre ASC;');
  return res.rows.map(mapRowToClient);
}

export async function dbGetClientById(id: string): Promise<Client | null> {
  const res = await pool.query('SELECT * FROM clients WHERE id = $1;', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToClient(res.rows[0]);
}

// --- CATALOG CONCEPTS REPOSITORY ---
export async function dbGetCatalogConcepts(): Promise<CatalogConcept[]> {
  const res = await pool.query('SELECT * FROM catalog_concepts ORDER BY descripcion ASC;');
  return res.rows.map(mapRowToCatalogConcept);
}

export async function dbGetCatalogConceptById(id: string): Promise<CatalogConcept | null> {
  const res = await pool.query('SELECT * FROM catalog_concepts WHERE id = $1;', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToCatalogConcept(res.rows[0]);
}

export async function dbCreateCatalogConcept(concept: CatalogConcept): Promise<CatalogConcept> {
  await pool.query(
    `INSERT INTO catalog_concepts (id, item, unidad, descripcion, precio_unitario)
     VALUES ($1, $2, $3, $4, $5);`,
    [concept.id, concept.item || '', concept.unidad, concept.descripcion, concept.precioUnitario]
  );
  return concept;
}

export async function dbUpdateCatalogConcept(id: string, updates: Partial<CatalogConcept>): Promise<CatalogConcept | null> {
  const existing = await dbGetCatalogConceptById(id);
  if (!existing) return null;

  const merged: CatalogConcept = {
    ...existing,
    ...updates,
  };

  await pool.query(
    `UPDATE catalog_concepts
     SET item = $1, unidad = $2, descripcion = $3, precio_unitario = $4, updated_at = NOW()
     WHERE id = $5;`,
    [merged.item || '', merged.unidad, merged.descripcion, merged.precioUnitario, id]
  );

  return merged;
}

export async function dbDeleteCatalogConcept(id: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM catalog_concepts WHERE id = $1;', [id]);
  return (res.rowCount ?? 0) > 0;
}

// --- SERVICE LOCATIONS (CEDIs) REPOSITORY ---
export async function dbGetServiceLocations(): Promise<ServiceLocation[]> {
  const res = await pool.query('SELECT * FROM service_locations ORDER BY division ASC, cedi ASC;');
  return res.rows.map(mapRowToServiceLocation);
}

export async function dbGetServiceLocationById(id: string): Promise<ServiceLocation | null> {
  const res = await pool.query('SELECT * FROM service_locations WHERE id = $1;', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToServiceLocation(res.rows[0]);
}

export async function dbCreateServiceLocation(location: ServiceLocation): Promise<ServiceLocation> {
  await pool.query(
    `INSERT INTO service_locations (id, division, cedi, direccion, activo)
     VALUES ($1, $2, $3, $4, $5);`,
    [location.id, location.division, location.cedi, JSON.stringify(location.direccion), location.activo ?? true]
  );
  return location;
}

export async function dbUpdateServiceLocation(id: string, updates: Partial<ServiceLocation>): Promise<ServiceLocation | null> {
  const existing = await dbGetServiceLocationById(id);
  if (!existing) return null;

  const merged: ServiceLocation = {
    ...existing,
    ...updates,
    direccion: {
      ...existing.direccion,
      ...(updates.direccion || {}),
    },
  };

  await pool.query(
    `UPDATE service_locations
     SET division = $1, cedi = $2, direccion = $3, activo = $4, updated_at = NOW()
     WHERE id = $5;`,
    [merged.division, merged.cedi, JSON.stringify(merged.direccion), merged.activo ?? true, id]
  );

  return merged;
}

export async function dbDeleteServiceLocation(id: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM service_locations WHERE id = $1;', [id]);
  return (res.rowCount ?? 0) > 0;
}

// --- ORDERS REPOSITORY ---
export async function dbGetOrders(): Promise<Order[]> {
  const res = await pool.query('SELECT * FROM orders ORDER BY fecha_orden DESC, id DESC;');
  return res.rows.map(mapRowToOrder);
}

export async function dbGetOrderById(id: string): Promise<Order | null> {
  const res = await pool.query('SELECT * FROM orders WHERE id = $1;', [id]);
  if (res.rows.length === 0) return null;
  return mapRowToOrder(res.rows[0]);
}

export async function dbCreateOrder(order: Order): Promise<Order> {
  await pool.query(
    `INSERT INTO orders (
      id, numero_pedido, folio, cliente_id, cliente_nombre, proveedor_id, proveedor_nombre,
      fecha_orden, solicito_nombre, solicito_telefono, ubicacion_servicio, conceptos, subtotal_cliente, costo_total_cliente, costo_proveedor,
      utilidad_estimada, estado, numero_recepcion, recepcion_registrada_por,
      numero_facturacion, facturacion_registrada_por, facturacion_pendiente,
      created_at, assigned_at, started_at, reception_recorded_at,
      manifest_uploaded_at, manifest_reviewed_at, invoiced_at, finalized_at,
      manifiestos, manifiesto_actual, historial
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7,
      $8, $9, $10, $11, $12, $13, $14,
      $15, $16, $17, $18,
      $19, $20, $21,
      $22, $23, $24, $25,
      $26, $27, $28, $29,
      $30, $31, $32, $33
    );`,
    [
      order.id,
      order.numeroPedido || order.folio,
      order.folio,
      order.clienteId,
      order.clienteNombre,
      order.proveedorId || null,
      order.proveedorNombre || null,
      order.fechaOrden,
      order.solicitoNombre || null,
      order.solicitoTelefono || null,
      JSON.stringify(order.ubicacionServicio || null),
      JSON.stringify(order.conceptos || []),
      order.subtotalCliente,
      order.costoTotalCliente,
      order.costoProveedor ?? null,
      order.utilidadEstimada ?? null,
      order.estado,
      order.numeroRecepcion || null,
      order.recepcionRegistradaPor || null,
      order.numeroFacturacion || null,
      order.facturacionRegistradaPor || null,
      order.facturacionPendiente || null,
      order.createdAt,
      order.assignedAt || null,
      order.startedAt || null,
      order.receptionRecordedAt || null,
      order.manifestUploadedAt || null,
      order.manifestReviewedAt || null,
      order.invoicedAt || null,
      order.finalizedAt || null,
      JSON.stringify(order.manifiestos || []),
      JSON.stringify(order.manifiestoActual || null),
      JSON.stringify(order.historial || []),
    ]
  );
  return order;
}

export async function dbUpdateOrder(order: Order): Promise<Order> {
  await pool.query(
    `UPDATE orders
     SET
       numero_pedido = $2,
       folio = $3,
       cliente_id = $4,
       cliente_nombre = $5,
       proveedor_id = $6,
       proveedor_nombre = $7,
       fecha_orden = $8,
       solicito_nombre = $9,
       solicito_telefono = $10,
       ubicacion_servicio = $11,
       conceptos = $12,
       subtotal_cliente = $13,
       costo_total_cliente = $14,
       costo_proveedor = $15,
       utilidad_estimada = $16,
       estado = $17,
       numero_recepcion = $18,
       recepcion_registrada_por = $19,
       numero_facturacion = $20,
       facturacion_registrada_por = $21,
       facturacion_pendiente = $22,
       assigned_at = $23,
       started_at = $24,
       reception_recorded_at = $25,
       manifest_uploaded_at = $26,
       manifest_reviewed_at = $27,
       invoiced_at = $28,
       finalized_at = $29,
       manifiestos = $30,
       manifiesto_actual = $31,
       historial = $32
     WHERE id = $1;`,
    [
      order.id,
      order.numeroPedido || order.folio,
      order.folio,
      order.clienteId,
      order.clienteNombre,
      order.proveedorId || null,
      order.proveedorNombre || null,
      order.fechaOrden,
      order.solicitoNombre || null,
      order.solicitoTelefono || null,
      JSON.stringify(order.ubicacionServicio || null),
      JSON.stringify(order.conceptos || []),
      order.subtotalCliente,
      order.costoTotalCliente,
      order.costoProveedor ?? null,
      order.utilidadEstimada ?? null,
      order.estado,
      order.numeroRecepcion || null,
      order.recepcionRegistradaPor || null,
      order.numeroFacturacion || null,
      order.facturacionRegistradaPor || null,
      order.facturacionPendiente || null,
      order.assignedAt || null,
      order.startedAt || null,
      order.receptionRecordedAt || null,
      order.manifestUploadedAt || null,
      order.manifestReviewedAt || null,
      order.invoicedAt || null,
      order.finalizedAt || null,
      JSON.stringify(order.manifiestos || []),
      JSON.stringify(order.manifiestoActual || null),
      JSON.stringify(order.historial || []),
    ]
  );
  return order;
}

export async function dbResetData(seed: {
  providers: Provider[];
  clients: Client[];
  catalogConcepts: CatalogConcept[];
  serviceLocations: ServiceLocation[];
  orders: Order[];
}): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN;');
    await client.query('DELETE FROM orders;');
    await client.query('DELETE FROM service_locations;');
    await client.query('DELETE FROM catalog_concepts;');
    await client.query('DELETE FROM clients;');
    await client.query('DELETE FROM providers;');

    for (const p of seed.providers) {
      const docs = p.autorizacionesDocumentos?.length
        ? p.autorizacionesDocumentos
        : p.autorizacionDocumento
        ? [p.autorizacionDocumento]
        : [];
      await client.query(
        `INSERT INTO providers (id, nombre, rfc, activo, telefono, email, direccion, autorizacion_documento, autorizaciones_documentos)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
        [
          p.id,
          p.nombre,
          p.rfc,
          p.activo,
          p.telefono || '',
          p.email || '',
          JSON.stringify(p.direccion || null),
          JSON.stringify(docs[0] || null),
          JSON.stringify(docs),
        ]
      );
    }

    for (const c of seed.clients) {
      await client.query(
        `INSERT INTO clients (id, nombre, rfc, email, telefono)
         VALUES ($1, $2, $3, $4, $5);`,
        [c.id, c.nombre, c.rfc, c.email || '', c.telefono || '']
      );
    }

    for (const cat of seed.catalogConcepts) {
      await client.query(
        `INSERT INTO catalog_concepts (id, item, unidad, descripcion, precio_unitario)
         VALUES ($1, $2, $3, $4, $5);`,
        [cat.id, cat.item || '', cat.unidad, cat.descripcion, cat.precioUnitario]
      );
    }

    for (const loc of seed.serviceLocations) {
      await client.query(
        `INSERT INTO service_locations (id, division, cedi, direccion, activo)
         VALUES ($1, $2, $3, $4, $5);`,
        [loc.id, loc.division, loc.cedi, JSON.stringify(loc.direccion), loc.activo ?? true]
      );
    }

    for (const ord of seed.orders) {
      await client.query(
        `INSERT INTO orders (
          id, numero_pedido, folio, cliente_id, cliente_nombre, proveedor_id, proveedor_nombre,
          fecha_orden, solicito_nombre, solicito_telefono, ubicacion_servicio, conceptos, subtotal_cliente, costo_total_cliente, costo_proveedor,
          utilidad_estimada, estado, numero_recepcion, recepcion_registrada_por,
          numero_facturacion, facturacion_registrada_por, facturacion_pendiente,
          created_at, assigned_at, started_at, reception_recorded_at,
          manifest_uploaded_at, manifest_reviewed_at, invoiced_at, finalized_at,
          manifiestos, manifiesto_actual, historial
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7,
          $8, $9, $10, $11, $12, $13, $14,
          $15, $16, $17, $18,
          $19, $20, $21,
          $22, $23, $24, $25,
          $26, $27, $28, $29,
          $30, $31, $32, $33
        );`,
        [
          ord.id,
          ord.numeroPedido || ord.folio,
          ord.folio,
          ord.clienteId,
          ord.clienteNombre,
          ord.proveedorId || null,
          ord.proveedorNombre || null,
          ord.fechaOrden,
          ord.solicitoNombre || null,
          ord.solicitoTelefono || null,
          JSON.stringify(ord.ubicacionServicio || null),
          JSON.stringify(ord.conceptos || []),
          ord.subtotalCliente,
          ord.costoTotalCliente,
          ord.costoProveedor ?? null,
          ord.utilidadEstimada ?? null,
          ord.estado,
          ord.numeroRecepcion || null,
          ord.recepcionRegistradaPor || null,
          ord.numeroFacturacion || null,
          ord.facturacionRegistradaPor || null,
          ord.facturacionPendiente || null,
          ord.createdAt,
          ord.assignedAt || null,
          ord.startedAt || null,
          ord.receptionRecordedAt || null,
          ord.manifestUploadedAt || null,
          ord.manifestReviewedAt || null,
          ord.invoicedAt || null,
          ord.finalizedAt || null,
          JSON.stringify(ord.manifiestos || []),
          JSON.stringify(ord.manifiestoActual || null),
          JSON.stringify(ord.historial || []),
        ]
      );
    }

    await client.query('COMMIT;');
  } catch (e) {
    await client.query('ROLLBACK;');
    throw e;
  } finally {
    client.release();
  }
}

// --- USERS & SESSIONS REPOSITORY ---
function mapRowToUser(row: any): AppUser {
  return {
    id: row.id,
    nombre: row.nombre,
    email: row.email,
    role: row.role as Role,
    entityId: row.entity_id || null,
    entityName: row.entity_name || null,
    activo: Boolean(row.activo),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : row.updated_at,
  };
}

export async function dbGetUsers(): Promise<AppUser[]> {
  const res = await pool.query(`
    SELECT u.*,
      CASE
        WHEN u.role = 'PROVIDER' THEN p.nombre
        WHEN u.role = 'CLIENT' THEN c.nombre
        ELSE NULL
      END AS entity_name
    FROM users u
    LEFT JOIN providers p ON u.role = 'PROVIDER' AND u.entity_id = p.id
    LEFT JOIN clients c ON u.role = 'CLIENT' AND u.entity_id = c.id
    ORDER BY u.created_at ASC, u.nombre ASC;
  `);
  return res.rows.map(mapRowToUser);
}

export async function dbGetUserById(id: string): Promise<AppUser | null> {
  const res = await pool.query(`
    SELECT u.*,
      CASE
        WHEN u.role = 'PROVIDER' THEN p.nombre
        WHEN u.role = 'CLIENT' THEN c.nombre
        ELSE NULL
      END AS entity_name
    FROM users u
    LEFT JOIN providers p ON u.role = 'PROVIDER' AND u.entity_id = p.id
    LEFT JOIN clients c ON u.role = 'CLIENT' AND u.entity_id = c.id
    WHERE u.id = $1;
  `, [id]);
  if (res.rows.length === 0) return null;
  return mapRowToUser(res.rows[0]);
}

export async function dbGetUserByEmailWithPassword(email: string): Promise<(AppUser & { passwordHash: string }) | null> {
  const res = await pool.query(`
    SELECT u.*,
      CASE
        WHEN u.role = 'PROVIDER' THEN p.nombre
        WHEN u.role = 'CLIENT' THEN c.nombre
        ELSE NULL
      END AS entity_name
    FROM users u
    LEFT JOIN providers p ON u.role = 'PROVIDER' AND u.entity_id = p.id
    LEFT JOIN clients c ON u.role = 'CLIENT' AND u.entity_id = c.id
    WHERE LOWER(u.email) = LOWER($1);
  `, [email.trim()]);
  if (res.rows.length === 0) return null;
  const row = res.rows[0];
  return {
    ...mapRowToUser(row),
    passwordHash: row.password_hash,
  };
}

export async function dbCreateUser(input: {
  id: string;
  nombre: string;
  email: string;
  password: string;
  role: Role;
  entityId?: string | null;
  activo?: boolean;
}): Promise<AppUser> {
  await pool.query(
    `INSERT INTO users (id, nombre, email, password_hash, role, entity_id, activo)
     VALUES ($1, $2, $3, $4, $5, $6, $7);`,
    [
      input.id,
      input.nombre.trim(),
      input.email.trim().toLowerCase(),
      hashPassword(input.password),
      input.role,
      input.entityId || null,
      input.activo !== false,
    ]
  );
  const created = await dbGetUserById(input.id);
  return created!;
}

export async function dbUpdateUser(
  id: string,
  updates: {
    nombre?: string;
    email?: string;
    password?: string;
    role?: Role;
    entityId?: string | null;
    activo?: boolean;
  }
): Promise<AppUser | null> {
  const existing = await dbGetUserById(id);
  if (!existing) return null;

  const nombre = updates.nombre !== undefined ? updates.nombre.trim() : existing.nombre;
  const email = updates.email !== undefined ? updates.email.trim().toLowerCase() : existing.email;
  const role = updates.role !== undefined ? updates.role : existing.role;
  const entityId = updates.entityId !== undefined ? updates.entityId : existing.entityId;
  const activo = updates.activo !== undefined ? updates.activo : existing.activo;

  if (updates.password && updates.password.trim().length > 0) {
    await pool.query(
      `UPDATE users
       SET nombre = $1, email = $2, password_hash = $3, role = $4, entity_id = $5, activo = $6, updated_at = NOW()
       WHERE id = $7;`,
      [nombre, email, hashPassword(updates.password), role, entityId || null, activo, id]
    );
  } else {
    await pool.query(
      `UPDATE users
       SET nombre = $1, email = $2, role = $3, entity_id = $4, activo = $5, updated_at = NOW()
       WHERE id = $6;`,
      [nombre, email, role, entityId || null, activo, id]
    );
  }

  return await dbGetUserById(id);
}

export async function dbDeleteUser(id: string): Promise<boolean> {
  const res = await pool.query('DELETE FROM users WHERE id = $1;', [id]);
  return (res.rowCount ?? 0) > 0;
}

export async function dbCreateSession(userId: string): Promise<string> {
  const token = crypto.randomBytes(48).toString('hex');
  await pool.query(
    `INSERT INTO user_sessions (token, user_id, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '7 days');`,
    [token, userId]
  );
  return token;
}

export async function dbGetSessionUser(token: string): Promise<AppUser | null> {
  if (!token) return null;
  const res = await pool.query(`
    SELECT u.*,
      CASE
        WHEN u.role = 'PROVIDER' THEN p.nombre
        WHEN u.role = 'CLIENT' THEN c.nombre
        ELSE NULL
      END AS entity_name
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    LEFT JOIN providers p ON u.role = 'PROVIDER' AND u.entity_id = p.id
    LEFT JOIN clients c ON u.role = 'CLIENT' AND u.entity_id = c.id
    WHERE s.token = $1 AND s.expires_at > NOW() AND u.activo = true;
  `, [token]);
  if (res.rows.length === 0) return null;
  return mapRowToUser(res.rows[0]);
}

export async function dbDeleteSession(token: string): Promise<void> {
  await pool.query('DELETE FROM user_sessions WHERE token = $1;', [token]);
}
