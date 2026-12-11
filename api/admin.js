import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

async function getAdminPassword() {
  const savedPass = await redis.get('fhs_admin_password');
  if (savedPass) return String(savedPass);
  return process.env.ADMIN_PASSWORD || '0834116117';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const currentPassword = await getAdminPassword();

  if (!password || String(password) !== currentPassword) {
    return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  }

  try {
    // บันทึกประวัติการเข้าใช้งานเมื่อกด Login หรือโหลดข้อมูลครั้งแรก
    if (action === 'login') {
      const accessLogs = (await redis.get('fhs_access_logs')) || [];
      const forwarded = req.headers['x-forwarded-for'];
      const ip = forwarded ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || 'Unknown IP');
      const nowStr = new Date().toLocaleString('th-TH', {
        timeZone: 'Asia/Bangkok',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      }) + ' น.';

      accessLogs.unshift({
        id: Date.now(),
        device: payload?.deviceInfo || 'Unknown Device',
        ip,
        time: nowStr
      });

      // เก็บประวัติล่าสุด 20 รายการ
      await redis.set('fhs_access_logs', accessLogs.slice(0, 20));
    }

    if (action === 'login' || action === 'getAll') {
      const orders = (await redis.get('fhs_orders')) || [];
      let trash = (await redis.get('fhs_trash')) || [];
      const packages = (await redis.get('fhs_packages')) || [];
      const accounts = (await redis.get('fhs_accounts')) || {};
      const accessLogs = (await redis.get('fhs_access_logs')) || [];

      const now = Date.now();
      const filteredTrash = trash.filter(item => (now - item.deletedTimestamp) < 24 * 60 * 60 * 1000);
      if (filteredTrash.length !== trash.length) {
        trash = filteredTrash;
        await redis.set('fhs_trash', trash);
      }

      return res.status(200).json({
        success: true,
        orders,
        trash,
        packages,
        accounts,
        accessLogs,
        currentPassword
      });
    }

    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const orders = (await redis.get('fhs_orders')) || [];
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    if (action === 'moveToTrash') {
      const { orderId } = payload;
      const orders = (await redis.get('fhs_orders')) || [];
      const trash = (await redis.get('fhs_trash')) || [];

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

        await redis.set('fhs_orders', remainingOrders);
        await redis.set('fhs_trash', trash);
      }
      return res.status(200).json({ success: true });
    }

    if (action === 'restoreTrash') {
      const { orderId } = payload;
      const orders = (await redis.get('fhs_orders')) || [];
      const trash = (await redis.get('fhs_trash')) || [];

      const target = trash.find(t => t.id === orderId);
      if (target) {
        const remainingTrash = trash.filter(t => t.id !== orderId);
        const { deletedAt, deletedTimestamp, ...restoredOrder } = target;
        orders.unshift(restoredOrder);

        await redis.set('fhs_orders', orders);
        await redis.set('fhs_trash', remainingTrash);
      }
      return res.status(200).json({ success: true });
    }

    if (action === 'deletePermanent') {
      const { orderId } = payload || {};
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
      const { accounts, newPassword } = payload;
      await redis.set('fhs_accounts', accounts);
      if (newPassword && /^\d{10}$/.test(newPassword)) {
        await redis.set('fhs_admin_password', newPassword);
      }
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (error) {
    return res.status(500).json({ error: 'Server error', details: error.message });
  }
}
