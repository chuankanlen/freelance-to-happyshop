import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
const DB_KEY = 'flh_shop_persistent_db_v1';
const MAX_VISITOR_LOGS = 200;

async function getDatabase() {
  let data = await redis.get(DB_KEY);
  if (!data || typeof data !== 'object') {
    data = {
      orders: [],
      deletedOrders: [],
      permanentDeletedIds: [],
      visitorLogs: []
    };
  }
  return {
    orders: Array.isArray(data.orders) ? data.orders : [],
    deletedOrders: Array.isArray(data.deletedOrders) ? data.deletedOrders : [],
    permanentDeletedIds: Array.isArray(data.permanentDeletedIds) ? data.permanentDeletedIds : [],
    visitorLogs: Array.isArray(data.visitorLogs) ? data.visitorLogs : []
  };
}

async function saveDatabase(db) {
  // บันทึกถาวรโดยไม่ตั้งเวลาหมดอายุ (no expiry)
  await redis.set(DB_KEY, db);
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

    // 1. ดึงข้อมูลทั้งหมด (ออเดอร์ + ถังขยะ + ประวัติเข้าชมหลังบ้าน)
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

    // 2. จัดการคำสั่งบันทึก/อัปเดตข้อมูล
    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      const { action } = body;

      // สร้างออเดอร์ใหม่
      if (action === 'create' && body.order) {
        const exists = db.orders.some(o => o.id === body.order.id);
        if (!exists && !db.permanentDeletedIds.includes(body.order.id)) {
          db.orders.unshift(body.order);
          await saveDatabase(db);
        }
        return res.status(200).json({ ok: true, connected: true, orders: db.orders });
      }

      // อัปเดตสถานะออเดอร์ (pending / verified / rejected)
      if (action === 'updateStatus' && body.id && body.status) {
        db.orders = db.orders.map(o =>
          o.id === body.id ? { ...o, status: body.status, updatedAt: new Date().toISOString() } : o
        );
        await saveDatabase(db);
        return res.status(200).json({ ok: true, connected: true, orders: db.orders });
      }

      // ย้ายออเดอร์ลงถังขยะ (เริ่มนับถอยหลัง 24 ชม.)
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

      // กู้คืนออเดอร์จากถังขยะ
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

      // ลบออเดอร์ถาวรรายรายการ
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

      // ล้างประวัติในถังขยะทั้งหมดถาวร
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

      // บันทึกประวัติการเข้าชม / เข้าหลังบ้านข้ามเครื่อง
      if (action === 'logVisitor' && body.log) {
        // ดึง IP จริงจาก Vercel Header หากฝั่งหน้าเว็บดึง IP ไม่ได้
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

      // ล้างประวัติการเข้าชมทั้งหมดบนคลาวด์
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
