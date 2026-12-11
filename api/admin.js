import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

async function getAdminPassword() {
  const savedPass = await redis.get('fhs_admin_password');
  if (savedPass) return String(savedPass);
  return process.env.ADMIN_PASSWORD || '0834116117';
}

// ฟังก์ชันค้นหาข้อมูลเก่าที่อาจเก็บไว้ในชื่อคีย์เดิมของ Upstash Redis
async function fetchOrdersWithLegacyFallback() {
  let orders = await redis.get('fhs_orders');
  if (Array.isArray(orders) && orders.length > 0) return orders;

  // ตรวจสอบชื่อคีย์เก่าที่อาจเคยใช้ก่อนหน้า
  const legacyKeys = ['orders', 'fhs_orders_list', 'flh_orders', 'payment_orders'];
  for (const key of legacyKeys) {
    const oldData = await redis.get(key);
    if (Array.isArray(oldData) && oldData.length > 0) {
      await redis.set('fhs_orders', oldData);
      return oldData;
    }
  }
  return Array.isArray(orders) ? orders : [];
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const currentPassword = await getAdminPassword();

  if (!password || String(password) !== currentPassword) {
    return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  }

  try {
    if (action === 'login' || action === 'getAll') {
      // ดึงข้อมูลพร้อมกันแบบ Parallel เพื่อความเร็วสูงสุด
      const [orders, rawTrash, packages, accounts] = await Promise.all([
        fetchOrdersWithLegacyFallback(),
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
        currentPassword
      });
    }

    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const orders = await fetchOrdersWithLegacyFallback();
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    if (action === 'moveToTrash') {
      const { orderId } = payload;
      const [orders, rawTrash] = await Promise.all([
        fetchOrdersWithLegacyFallback(),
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
        fetchOrdersWithLegacyFallback(),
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
      const tasks = [redis.set('fhs_accounts', accounts)];
      if (newPassword && /^\d{10}$/.test(newPassword)) {
        tasks.push(redis.set('fhs_admin_password', newPassword));
      }
      await Promise.all(tasks);
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (error) {
    return res.status(500).json({ error: 'Server error', details: error.message });
  }
}
