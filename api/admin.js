import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

async function getAllPasswords() {
  const [adminPass, trashPass, logsPass] = await Promise.all([
    redis.get('fhs_admin_password'),
    redis.get('fhs_trash_password'),
    redis.get('fhs_logs_password')
  ]);
  return {
    adminPassword: String(adminPass || process.env.ADMIN_PASSWORD || '0834116117'),
    trashPassword: String(trashPass || '1122334455'),
    logsPassword: String(logsPass || '9988776655')
  };
}

// ฟังก์ชันสแกนดึงข้อมูลออเดอร์เก่าทั้งหมดที่อยู่ในฐานข้อมูล FL-HS อัตโนมัติ
async function fetchOrdersAutoMigrate() {
  let currentOrders = await redis.get('fhs_orders');
  if (Array.isArray(currentOrders) && currentOrders.length > 0) {
    return currentOrders;
  }

  // สแกนหาทุกคีย์ใน Redis เพื่อหาข้อมูลออเดอร์เก่า
  const allKeys = await redis.keys('*');
  let recoveredOrders = [];

  for (const key of allKeys) {
    if (['fhs_packages', 'fhs_accounts', 'fhs_trash', 'fhs_visitor_logs', 'fhs_access_logs', 'fhs_admin_password', 'fhs_trash_password', 'fhs_logs_password'].includes(key)) {
      continue;
    }
    try {
      const val = await redis.get(key);
      if (Array.isArray(val) && val.length > 0 && val[0]?.id && (val[0]?.amount !== undefined || val[0]?.packageName)) {
        recoveredOrders = recoveredOrders.concat(val);
      } else if (val && typeof val === 'object' && Array.isArray(val.orders)) {
        recoveredOrders = recoveredOrders.concat(val.orders);
      }
    } catch (e) {
      // ข้ามคีย์ที่ไม่ใช่ JSON Array
    }
  }

  if (recoveredOrders.length > 0) {
    // กรองรายการซ้ำตาม id
    const uniqueMap = new Map();
    recoveredOrders.forEach(item => {
      if (item && item.id) uniqueMap.set(item.id, item);
    });
    const merged = Array.from(uniqueMap.values());
    await redis.set('fhs_orders', merged);
    return merged;
  }

  return Array.isArray(currentOrders) ? currentOrders : [];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const passwords = await getAllPasswords();

  if (!password || String(password) !== passwords.adminPassword) {
    return res.status(401).json({ error: 'รหัสผ่านเข้าสู่ระบบหลังบ้านไม่ถูกต้อง' });
  }

  try {
    // บันทึกประวัติเครื่องและ IP เมื่อเข้าสู่ระบบหลังบ้าน
    if (action === 'login') {
      const accessLogs = (await redis.get('fhs_access_logs')) || [];
      const forwarded = req.headers['x-forwarded-for'];
      const ip = forwarded ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || 'Unknown IP');
      const nowStr = new Date().toLocaleString('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
      }) + ' น.';

      accessLogs.unshift({
        id: Date.now(),
        device: payload?.deviceInfo || 'Unknown Device',
        ip,
        time: nowStr
      });

      await redis.set('fhs_access_logs', accessLogs.slice(0, 40));
    }

    if (action === 'login' || action === 'getAll') {
      const [orders, rawTrash, packages, accounts] = await Promise.all([
        fetchOrdersAutoMigrate(),
        redis.get('fhs_trash'),
        redis.get('fhs_packages'),
        redis.get('fhs_accounts')
      ]);

      let trash = Array.isArray(rawTrash) ? rawTrash : [];
      const now = Date.now();
      const filteredTrash = trash.filter(item => (now - (item.deletedTimestamp || now)) < 24 * 60 * 60 * 1000);
      if (filteredTrash.length !== trash.length) {
        trash = filteredTrash;
        await redis.set('fhs_trash', trash);
      }

      return res.status(200).json({
        success: true,
        orders,
        trash,
        packages: packages || [],
        accounts: accounts || {},
        passwords
      });
    }

    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const orders = await fetchOrdersAutoMigrate();
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    if (action === 'moveToTrash') {
      const { orderId } = payload;
      const [orders, rawTrash] = await Promise.all([
        fetchOrdersAutoMigrate(),
        redis.get('fhs_trash')
      ]);
      const trash = Array.isArray(rawTrash) ? rawTrash : [];

      const target = orders.find(o => o.id === orderId);
      if (target) {
        const remainingOrders = orders.filter(o => o.id !== orderId);
        const nowStr = new Date().toLocaleString('th-TH', {
          timeZone: 'Asia/Bangkok',
          day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
        }) + ' น.';

        trash.unshift({
          ...target,
          deletedAt: nowStr,
          deletedTimestamp: Date.now()
        });

        await Promise.all([
          redis.set('fhs_orders', remainingOrders),
          redis.set('fhs_trash', trash)
        ]);
      }
      return res.status(200).json({ success: true });
    }

    if (action === 'restoreTrash') {
      const { orderId } = payload;
      const [orders, rawTrash] = await Promise.all([
        fetchOrdersAutoMigrate(),
        redis.get('fhs_trash')
      ]);
      const trash = Array.isArray(rawTrash) ? rawTrash : [];

      const target = trash.find(t => t.id === orderId);
      if (target) {
        const remainingTrash = trash.filter(t => t.id !== orderId);
        const { deletedAt, deletedTimestamp, ...restoredOrder } = target;
        orders.unshift(restoredOrder);

        await Promise.all([
          redis.set('fhs_orders', orders),
          redis.set('fhs_trash', remainingTrash)
        ]);
      }
      return res.status(200).json({ success: true });
    }

    // ลบถาวรโดยตรวจสอบรหัสผ่านจุดที่ 2 (trashPassword) ฝั่ง Server
    if (action === 'deletePermanent') {
      const { orderId, confirmTrashPassword } = payload || {};
      if (!confirmTrashPassword || String(confirmTrashPassword) !== passwords.trashPassword) {
        return res.status(403).json({ error: 'รหัสผ่านสำหรับล้างประวัติถาวรไม่ถูกต้อง' });
      }

      if (orderId) {
        const trash = (await redis.get('fhs_trash')) || [];
        await redis.set('fhs_trash', trash.filter(t => t.id !== orderId));
      } else {
        await redis.set('fhs_trash', []);
      }
      return res.status(200).json({ success: true });
    }

    if (action === 'savePackages') {
      await redis.set('fhs_packages', payload.packages);
      return res.status(200).json({ success: true });
    }

    // บันทึกบัญชีรับเงินและรหัสผ่านทั้ง 3 จุด
    if (action === 'saveSettings') {
      const { accounts, newAdminPassword, newTrashPassword, newLogsPassword } = payload;
      const tasks = [redis.set('fhs_accounts', accounts)];

      if (newAdminPassword && /^\d{10}$/.test(newAdminPassword)) {
        tasks.push(redis.set('fhs_admin_password', newAdminPassword));
      }
      if (newTrashPassword && /^\d{10}$/.test(newTrashPassword)) {
        tasks.push(redis.set('fhs_trash_password', newTrashPassword));
      }
      if (newLogsPassword && /^\d{10}$/.test(newLogsPassword)) {
        tasks.push(redis.set('fhs_logs_password', newLogsPassword));
      }

      await Promise.all(tasks);
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (error) {
    return res.status(500).json({ error: 'Server error', details: error.message });
  }
}
