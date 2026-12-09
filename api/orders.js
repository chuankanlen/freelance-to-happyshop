// ไฟล์: api/orders.js
export default async function handler(req, res) {
  // รองรับ CORS และ Preflight
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!KV_URL || !KV_TOKEN) {
    return res.status(500).json({ error: 'ไม่พบค่าเชื่อมต่อ KV_REST_API_URL ใน Vercel' });
  }

  // ฟังก์ชันคุยกับฐานข้อมูล Upstash Redis ผ่าน REST API โดยตรง (ไม่ต้องลง npm เพิ่ม)
  async function redisCmd(commandArray) {
    const response = await fetch(KV_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${KV_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commandArray),
    });
    const data = await response.json();
    return data.result;
  }

  const STORAGE_KEY = 'flh_shop_persistent_db_v1';

  try {
    // 1. ดึงข้อมูลทั้งหมด (GET)
    if (req.method === 'GET') {
      const raw = await redisCmd(['GET', STORAGE_KEY]);
      const db = raw ? JSON.parse(raw) : { orders: [], deletedOrders: [], permanentDeletedIds: [] };
      return res.status(200).json({
        ok: true,
        connected: true,
        orders: db.orders || [],
        deletedOrders: db.deletedOrders || [],
        permanentDeletedIds: db.permanentDeletedIds || [],
      });
    }

    // 2. เพิ่มออเดอร์ใหม่ / อัปเดตสถานะ / ย้ายลงถังขยะ / กู้คืน / ลบถาวร (POST)
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const raw = await redisCmd(['GET', STORAGE_KEY]);
      const db = raw ? JSON.parse(raw) : { orders: [], deletedOrders: [], permanentDeletedIds: [] };

      db.orders = Array.isArray(db.orders) ? db.orders : [];
      db.deletedOrders = Array.isArray(db.deletedOrders) ? db.deletedOrders : [];
      db.permanentDeletedIds = Array.isArray(db.permanentDeletedIds) ? db.permanentDeletedIds : [];

      const action = body.action || 'create';

      if (action === 'create' && body.order) {
        // เพิ่มออเดอร์ใหม่จากหน้าลูกค้า
        const exists = db.orders.some((o) => o.id === body.order.id || o.code === body.order.code);
        if (!exists) {
          db.orders.unshift(body.order);
        }
      } else if (action === 'updateStatus' && body.id) {
        // อัปเดตสถานะ (approved / rejected / pending)
        db.orders = db.orders.map((o) =>
          o.id === body.id || o.code === body.id ? { ...o, status: body.status } : o
        );
      } else if (action === 'softDelete' && body.id) {
        // ย้ายไปประวัติการลบ (ถังขยะ)
        const target = db.orders.find((o) => o.id === body.id || o.code === body.id);
        if (target) {
          db.orders = db.orders.filter((o) => o.id !== target.id && o.code !== target.code);
          db.deletedOrders.unshift({ ...target, deletedAt: body.deletedAt || new Date().toISOString() });
        }
      } else if (action === 'restore' && body.id) {
        // กู้คืนรายการกลับตารางหลัก
        const target = db.deletedOrders.find((o) => o.id === body.id || o.code === body.id);
        if (target) {
          db.deletedOrders = db.deletedOrders.filter((o) => o.id !== target.id && o.code !== target.code);
          const { deletedAt, ...restored } = target;
          db.orders.unshift(restored);
        }
      } else if (action === 'permanentDelete' && body.id) {
        // ลบถาวร
        db.orders = db.orders.filter((o) => o.id !== body.id && o.code !== body.id);
        db.deletedOrders = db.deletedOrders.filter((o) => o.id !== body.id && o.code !== body.id);
        if (!db.permanentDeletedIds.includes(body.id)) {
          db.permanentDeletedIds.push(body.id);
        }
      } else if (action === 'clearTrash') {
        // ล้างประวัติการลบทั้งหมดถาวร
        db.deletedOrders.forEach((item) => {
          if (item.id && !db.permanentDeletedIds.includes(item.id)) db.permanentDeletedIds.push(item.id);
          if (item.code && !db.permanentDeletedIds.includes(item.code)) db.permanentDeletedIds.push(item.code);
        });
        db.deletedOrders = [];
      } else if (action === 'syncFull' && body.state) {
        // ซิงค์สถานะทั้งหมดจากหน้าเว็บ
        db.orders = body.state.orders || db.orders;
        db.deletedOrders = body.state.deletedOrders || db.deletedOrders;
        db.permanentDeletedIds = body.state.permanentDeletedIds || db.permanentDeletedIds;
      }

      await redisCmd(['SET', STORAGE_KEY, JSON.stringify(db)]);
      return res.status(200).json({ ok: true, db });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
