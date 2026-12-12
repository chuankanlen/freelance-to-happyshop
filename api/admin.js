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

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const passwords = await getAllPasswords();

  if (!password || String(password) !== passwords.adminPassword) {
    return res.status(401).json({ error: 'รหัสผ่านเข้าสู่ระบบหลังบ้านไม่ถูกต้อง' });
  }

  try {
    // ดึงรูปสลิปเฉพาะรายการที่แอดมินกดดู (Lazy Load)
    if (action === 'getSlip') {
      const { orderId, isTrash } = payload || {};
      const key = isTrash ? 'fhs_trash' : 'fhs_orders';
      const list = (await redis.get(key)) || [];
      const found = Array.isArray(list) ? list.find(item => item.id === orderId) : null;
      return res.status(200).json({ success: true, slip: found?.slip || '' });
    }

    if (action === 'login' || action === 'getAll') {
      const [rawOrders, rawTrash, packages, accounts, rawAccessLogs] = await Promise.all([
        redis.get('fhs_orders'),
        redis.get('fhs_trash'),
        redis.get('fhs_packages'),
        redis.get('fhs_accounts'),
        action === 'login' ? redis.get('fhs_access_logs') : Promise.resolve(null)
      ]);

      const orders = Array.isArray(rawOrders) ? rawOrders : [];
      let trash = Array.isArray(rawTrash) ? rawTrash : [];
      const writeTasks = [];

      if (action === 'login') {
        const accessLogs = Array.isArray(rawAccessLogs) ? rawAccessLogs : [];
        const forwarded = req.headers['x-forwarded-for'];
        const ip = forwarded ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || 'Unknown IP');
        const nowStr = new Date().toLocaleString('th-TH', {
          timeZone: 'Asia/Bangkok',
          day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
        }) + ' น.';

        accessLogs.unshift({
          id: Date.now() + Math.floor(Math.random() * 1000),
          device: payload?.deviceInfo || 'Unknown Device',
          ip,
          time: nowStr
        });
        writeTasks.push(redis.set('fhs_access_logs', accessLogs.slice(0, 50)));
      }

      const now = Date.now();
      const filteredTrash = trash.filter(item => (now - (item.deletedTimestamp || now)) < 24 * 60 * 60 * 1000);
      if (filteredTrash.length !== trash.length) {
        trash = filteredTrash;
        writeTasks.push(redis.set('fhs_trash', trash));
      }

      if (writeTasks.length > 0) await Promise.all(writeTasks);

      // ตัดรูปสลิปขนาดใหญ่ออกตอนโหลดตารางหลัก เพื่อให้หน้าหลังบ้านเปิดติดทันที
      const lightOrders = orders.map(({ slip, ...rest }) => ({ ...rest, hasSlip: Boolean(slip) }));
      const lightTrash = trash.map(({ slip, ...rest }) => ({ ...rest, hasSlip: Boolean(slip) }));

      return res.status(200).json({
        success: true,
        orders: lightOrders,
        trash: lightTrash,
        packages: packages || [],
        accounts: accounts || {}
      });
    }

    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const rawOrders = await redis.get('fhs_orders');
      const orders = Array.isArray(rawOrders) ? rawOrders : [];
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    if (action === 'moveToTrash') {
      const { orderId } = payload;
      const [rawOrders, rawTrash] = await Promise.all([
        redis.get('fhs_orders'),
        redis.get('fhs_trash')
      ]);
      const orders = Array.isArray(rawOrders) ? rawOrders : [];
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
      const [rawOrders, rawTrash] = await Promise.all([
        redis.get('fhs_orders'),
        redis.get('fhs_trash')
      ]);
      const orders = Array.isArray(rawOrders) ? rawOrders : [];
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
