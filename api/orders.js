const DB_KEY = 'flh_shop_persistent_db_v1';
const MAX_VISITOR_LOGS = 200;

function getUpstashConfig() {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    process.env.REDIS_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    process.env.REDIS_TOKEN;

  if (!url || !token) {
    throw new Error('Missing Upstash Redis environment variables');
  }
  return { url: url.replace(/\/$/, ''), token };
}

async function redisCommand(commandArgs) {
  const { url, token } = getUpstashConfig();
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(commandArgs)
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Upstash HTTP ${response.status}: ${errText}`);
  }

  const json = await response.json();
  if (json.error) {
    throw new Error(json.error);
  }
  return json.result;
}

async function getDatabase() {
  const raw = await redisCommand(['GET', DB_KEY]);
  let data = null;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  } else if (raw && typeof raw === 'object') {
    data = raw;
  }

  if (!data || typeof data !== 'object') {
    data = {
      orders: [],
      deletedOrders: [],
      permanentDeletedIds: [],
      visitorLogs: [],
      authConfig: {}
    };
  }

  return {
    orders: Array.isArray(data.orders) ? data.orders : [],
    deletedOrders: Array.isArray(data.deletedOrders) ? data.deletedOrders : [],
    permanentDeletedIds: Array.isArray(data.permanentDeletedIds) ? data.permanentDeletedIds : [],
    visitorLogs: Array.isArray(data.visitorLogs) ? data.visitorLogs : [],
    authConfig: data.authConfig && typeof data.authConfig === 'object' ? data.authConfig : {}
  };
}

async function saveDatabase(db) {
  await redisCommand(['SET', DB_KEY, JSON.stringify(db)]);
}

function getExpectedPasswords(db) {
  return {
    admin: String(process.env.ADMIN_PASSCODE || (db.authConfig && db.authConfig.adminPasscode) || '0834116117'),
    trash: String(process.env.TRASH_PASSCODE || (db.authConfig && db.authConfig.trashPasscode) || '1111'),
    logs: String(process.env.LOGS_PASSCODE || (db.authConfig && db.authConfig.logsPasscode) || '0000')
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const db = await getDatabase();

    if (req.method === 'GET') {
      return res.status(200).json({
        ok: true,
        connected: true,
        orders: db.orders,
        deletedOrders: db.deletedOrders,
        permanentDeletedIds: db.permanentDeletedIds,
        visitorLogs: db.visitorLogs
      });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const { action } = body;

      // ตรวจสอบรหัสผ่านฝั่ง Server (ไม่เปิดเผยรหัสผ่านในโค้ดหน้าเว็บ)
      if (action === 'verifyPassword') {
        const type = String(body.type || 'admin');
        const inputPass = String(body.password || '').trim();
        const passwords = getExpectedPasswords(db);
        const expected = passwords[type] || passwords.admin;
        const valid = inputPass.length > 0 && inputPass === expected;

        return res.status(200).json({
          ok: true,
          connected: true,
          valid
        });
      }

      // อัปเดตรหัสผ่านแอดมินฝั่ง Server
      if (action === 'updateAdminPassword') {
        const newPasscode = String(body.newPasscode || '').trim();
        if (!/^\d{10}$/.test(newPasscode)) {
          return res.status(400).json({ ok: false, error: 'Invalid passcode format' });
        }
        db.authConfig = {
          ...(db.authConfig || {}),
          adminPasscode: newPasscode
        };
        await saveDatabase(db);
        return res.status(200).json({ ok: true, connected: true });
      }

      if (action === 'create' && body.order) {
        const exists = db.orders.some(o => o.id === body.order.id);
        if (!exists && !db.permanentDeletedIds.includes(body.order.id)) {
          db.orders.unshift(body.order);
          await saveDatabase(db);
        }
        return res.status(200).json({ ok: true, connected: true, orders: db.orders });
      }

      if (action === 'updateStatus' && body.id && body.status) {
        db.orders = db.orders.map(o =>
          o.id === body.id ? { ...o, status: body.status, updatedAt: new Date().toISOString() } : o
        );
        await saveDatabase(db);
        return res.status(200).json({ ok: true, connected: true, orders: db.orders });
      }

      if (action === 'softDelete' && body.id) {
        const target = db.orders.find(o => o.id === body.id);
        if (target) {
          db.orders = db.orders.filter(o => o.id !== body.id);
          const deletedItem = {
            ...target,
            deletedAt: body.deletedAt || new Date().toISOString()
          };
          db.deletedOrders = [deletedItem, ...db.deletedOrders.filter(d => d.id !== body.id)];
          await saveDatabase(db);
        }
        return res.status(200).json({
          ok: true,
          connected: true,
          orders: db.orders,
          deletedOrders: db.deletedOrders
        });
      }

      if (action === 'restore' && body.id) {
        const target = db.deletedOrders.find(d => d.id === body.id);
        if (target) {
          db.deletedOrders = db.deletedOrders.filter(d => d.id !== body.id);
          const { deletedAt, ...restoredOrder } = target;
          db.orders = [restoredOrder, ...db.orders.filter(o => o.id !== body.id)];
          await saveDatabase(db);
        }
        return res.status(200).json({
          ok: true,
          connected: true,
          orders: db.orders,
          deletedOrders: db.deletedOrders
        });
      }

      if (action === 'permanentDelete' && body.id) {
        db.orders = db.orders.filter(o => o.id !== body.id);
        db.deletedOrders = db.deletedOrders.filter(d => d.id !== body.id);
        if (!db.permanentDeletedIds.includes(body.id)) {
          db.permanentDeletedIds.push(body.id);
        }
        await saveDatabase(db);
        return res.status(200).json({
          ok: true,
          connected: true,
          orders: db.orders,
          deletedOrders: db.deletedOrders,
          permanentDeletedIds: db.permanentDeletedIds
        });
      }

      if (action === 'clearTrash') {
        const trashIds = db.deletedOrders.map(d => d.id);
        db.permanentDeletedIds = Array.from(new Set([...db.permanentDeletedIds, ...trashIds]));
        db.deletedOrders = [];
        await saveDatabase(db);
        return res.status(200).json({
          ok: true,
          connected: true,
          deletedOrders: [],
          permanentDeletedIds: db.permanentDeletedIds
        });
      }

      if (action === 'logVisitor' && body.log) {
        const forwardedIp = req.headers['x-forwarded-for']
          ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
          : (req.headers['x-real-ip'] || '');

        const newLog = {
          ...body.log,
          ip: (!body.log.ip || body.log.ip === 'ไม่ทราบ IP') && forwardedIp ? forwardedIp : (body.log.ip || 'ไม่ทราบ IP')
        };

        const exists = db.visitorLogs.some(item => item.id === newLog.id);
        if (!exists) {
          db.visitorLogs = [newLog, ...db.visitorLogs].slice(0, MAX_VISITOR_LOGS);
          await saveDatabase(db);
        }
        return res.status(200).json({
          ok: true,
          connected: true,
          visitorLogs: db.visitorLogs
        });
      }

      if (action === 'clearVisitorLogs') {
        db.visitorLogs = [];
        await saveDatabase(db);
        return res.status(200).json({
          ok: true,
          connected: true,
          visitorLogs: []
        });
      }

      return res.status(400).json({ ok: false, error: 'Invalid action' });
    }

    return res.status(405).json({ ok: false, error: 'Method not allowed' });
  } catch (error) {
    console.error('Upstash Redis API Error:', error);
    return res.status(500).json({
      ok: false,
      connected: false,
      error: error.message || 'Internal Server Error'
    });
  }
}