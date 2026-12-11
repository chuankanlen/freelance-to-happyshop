export default async function handler(req, res) {
  // CORS Headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const UPSTASH_URL = process.env.UPSTASH_REDIS_REST_URL;
  const UPSTASH_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN;
  const DB_KEY = 'flh_shop_persistent_db_v1';

  // รหัสผ่านฝั่ง Server (ตั้งค่าผ่าน Vercel Environment Variables ได้)
  const ADMIN_PASS = process.env.ADMIN_PASSWORD || '0834116117';
  const TRASH_PASS = process.env.TRASH_PASSWORD || '1111';
  const LOGS_PASS = process.env.LOGS_PASSWORD || '0000';

  const defaultData = {
    orders: [],
    deletedOrders: [],
    permanentDeletedIds: [],
    visitorLogs: [],
    storeConfig: null
  };

  async function getDbData() {
    if (!UPSTASH_URL || !UPSTASH_TOKEN) return { ...defaultData };
    try {
      const response = await fetch(`${UPSTASH_URL}/get/${DB_KEY}`, {
        headers: { Authorization: `Bearer ${UPSTASH_TOKEN}` }
      });
      const json = await response.json();
      if (!json.result) return { ...defaultData };
      const parsed = typeof json.result === 'string' ? JSON.parse(json.result) : json.result;
      return {
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        deletedOrders: Array.isArray(parsed.deletedOrders) ? parsed.deletedOrders : [],
        permanentDeletedIds: Array.isArray(parsed.permanentDeletedIds) ? parsed.permanentDeletedIds : [],
        visitorLogs: Array.isArray(parsed.visitorLogs) ? parsed.visitorLogs : [],
        storeConfig: parsed.storeConfig || null
      };
    } catch (err) {
      console.error('Upstash GET error:', err);
      return { ...defaultData };
    }
  }

  async function saveDbData(data) {
    if (!UPSTASH_URL || !UPSTASH_TOKEN) return false;
    try {
      const response = await fetch(`${UPSTASH_URL}/set/${DB_KEY}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${UPSTASH_TOKEN}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(data)
      });
      const json = await response.json();
      return json.result === 'OK';
    } catch (err) {
      console.error('Upstash SET error:', err);
      return false;
    }
  }

  // ดึง IP จริงจาก Header ของ Vercel
  function getClientIp(request) {
    const forwarded = request.headers['x-forwarded-for'];
    if (forwarded) {
      return forwarded.split(',')[0].trim();
    }
    return request.headers['x-real-ip'] || request.socket?.remoteAddress || 'Unknown';
  }

  if (req.method === 'GET') {
    const data = await getDbData();
    return res.status(200).json({
      success: true,
      online: Boolean(UPSTASH_URL && UPSTASH_TOKEN),
      ...data
    });
  }

  if (req.method === 'POST') {
    const body = req.body || {};
    const { action } = body;

    // 1. ตรวจสอบรหัสผ่านฝั่ง Server (Zero-Exposure)
    if (action === 'verifyPassword') {
      const { role, password } = body;
      let isValid = false;
      if (role === 'admin' && password === ADMIN_PASS) isValid = true;
      if (role === 'trash' && password === TRASH_PASS) isValid = true;
      if (role === 'logs' && password === LOGS_PASS) isValid = true;
      return res.status(200).json({ success: true, valid: isValid });
    }

    const db = await getDbData();

    // 2. บันทึกประวัติการเข้าชมและเข้าหลังบ้าน (ซิงค์ข้ามเครื่อง)
    if (action === 'logVisitor') {
      const serverIp = getClientIp(req);
      const entry = body.log || {};
      const finalIp = (entry.ip && entry.ip !== 'กำลังตรวจสอบ...' && entry.ip !== 'Unknown')
        ? entry.ip
        : serverIp;

      const newLog = {
        id: entry.id || `log_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: entry.timestamp || new Date().toISOString(),
        type: entry.type || 'visit',
        ip: finalIp,
        location: entry.location || 'Thailand',
        device: entry.device || 'Unknown Device',
        browser: entry.browser || 'Unknown Browser',
        screen: entry.screen || '-',
        timezone: entry.timezone || 'Asia/Bangkok',
        referrer: entry.referrer || 'Direct'
      };

      db.visitorLogs = [newLog, ...db.visitorLogs].slice(0, 150);
      await saveDbData(db);
      return res.status(200).json({ success: true, visitorLogs: db.visitorLogs });
    }

    // 3. ล้างประวัติการเข้าชม
    if (action === 'clearVisitorLogs') {
      db.visitorLogs = [];
      await saveDbData(db);
      return res.status(200).json({ success: true, visitorLogs: [] });
    }

    // 4. บันทึกการตั้งค่าบัญชีและ QR Code ลงคลาวด์
    if (action === 'saveStoreConfig') {
      db.storeConfig = body.storeConfig || null;
      await saveDbData(db);
      return res.status(200).json({ success: true, storeConfig: db.storeConfig });
    }

    // 5. เพิ่มออเดอร์ใหม่
    if (action === 'createOrder') {
      const order = body.order;
      if (order && !db.permanentDeletedIds.includes(order.id)) {
        db.orders = [order, ...db.orders.filter(o => o.id !== order.id)];
        await saveDbData(db);
      }
      return res.status(200).json({ success: true, ...db });
    }

    // 6. อัปเดตสถานะออเดอร์ (อนุมัติ / ปฏิเสธ / รอตรวจ)
    if (action === 'updateOrderStatus') {
      const { orderId, status } = body;
      db.orders = db.orders.map(o => o.id === orderId ? { ...o, status } : o);
      await saveDbData(db);
      return res.status(200).json({ success: true, ...db });
    }

    // 7. ย้ายลงถังขยะ (Soft Delete)
    if (action === 'softDeleteOrder') {
      const { orderId } = body;
      const target = db.orders.find(o => o.id === orderId);
      if (target) {
        db.orders = db.orders.filter(o => o.id !== orderId);
        db.deletedOrders = [{ ...target, deletedAt: new Date().toISOString() }, ...db.deletedOrders];
        await saveDbData(db);
      }
      return res.status(200).json({ success: true, ...db });
    }

    // 8. กู้คืนจากถังขยะ
    if (action === 'restoreOrder') {
      const { orderId } = body;
      const target = db.deletedOrders.find(o => o.id === orderId);
      if (target) {
        const { deletedAt, ...restored } = target;
        db.deletedOrders = db.deletedOrders.filter(o => o.id !== orderId);
        db.orders = [restored, ...db.orders];
        await saveDbData(db);
      }
      return res.status(200).json({ success: true, ...db });
    }

    // 9. ลบถาวรรายรายการ
    if (action === 'permanentDeleteOrder') {
      const { orderId } = body;
      db.orders = db.orders.filter(o => o.id !== orderId);
      db.deletedOrders = db.deletedOrders.filter(o => o.id !== orderId);
      if (!db.permanentDeletedIds.includes(orderId)) {
        db.permanentDeletedIds.push(orderId);
      }
      await saveDbData(db);
      return res.status(200).json({ success: true, ...db });
    }

    // 10. ล้างถังขยะทั้งหมด
    if (action === 'clearAllTrash') {
      const ids = db.deletedOrders.map(o => o.id);
      db.permanentDeletedIds = Array.from(new Set([...db.permanentDeletedIds, ...ids]));
      db.deletedOrders = [];
      await saveDbData(db);
      return res.status(200).json({ success: true, ...db });
    }

    return res.status(400).json({ success: false, message: 'Unknown action' });
  }

  return res.status(405).json({ success: false, message: 'Method Not Allowed' });
}
