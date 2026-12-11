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
    trashPassword: String(trashPass || '1234567890'),
    logsPassword: String(logsPass || '1234567890')
  };
}

function tryParseJSON(item) {
  if (typeof item === 'string') {
    try { return JSON.parse(item); } catch { return item; }
  }
  return item;
}

// ฟังก์ชัน Deep Scan ดึงข้อมูลเก่าทุก Type (String, Hash, List, Set) จาก FL-HS
async function deepScanLegacyOrders(forceRescan = false) {
  let currentOrders = await redis.get('fhs_orders');
  if (!Array.isArray(currentOrders)) currentOrders = [];

  if (!forceRescan && currentOrders.length > 0) {
    return { orders: currentOrders, scannedKeys: [] };
  }

  const allKeys = await redis.keys('*');
  const systemKeys = new Set([
    'fhs_packages', 'fhs_accounts', 'fhs_trash',
    'fhs_visitor_logs', 'fhs_access_logs',
    'fhs_admin_password', 'fhs_trash_password', 'fhs_logs_password'
  ]);

  let extractedItems = [...currentOrders];
  let foundKeys = [];

  for (const key of allKeys) {
    if (systemKeys.has(key)) continue;
    try {
      const keyType = await redis.type(key);
      let rawRecords = [];

      if (keyType === 'string') {
        const val = tryParseJSON(await redis.get(key));
        if (Array.isArray(val)) rawRecords = val;
        else if (val && typeof val === 'object') {
          if (Array.isArray(val.orders)) rawRecords = val.orders;
          else if (val.id || val.amount || val.packageName) rawRecords = [val];
          else rawRecords = Object.values(val);
        }
      } else if (keyType === 'hash') {
        const hashObj = await redis.hgetall(key);
        if (hashObj) rawRecords = Object.values(hashObj);
      } else if (keyType === 'list') {
        rawRecords = await redis.lrange(key, 0, -1);
      } else if (keyType === 'set') {
        rawRecords = await redis.smembers(key);
      }

      let matchedInThisKey = 0;
      for (const raw of rawRecords) {
        const item = tryParseJSON(raw);
        if (item && typeof item === 'object' && (item.amount !== undefined || item.packageName || item.slip || item.orderId)) {
          extractedItems.push({
            id: item.id || item.orderId || `FLH-${Math.floor(100000 + Math.random() * 900000)}`,
            createdAt: item.createdAt || item.time || item.date || '-',
            packageName: item.packageName || item.package || item.title || 'รายการสั่งซื้อเดิม',
            amount: Number(item.amount || item.price || 0),
            accountUsed: item.accountUsed || item.account || '-',
            slip: item.slip || item.slipBase64 || item.slipImage || '',
            status: item.status || 'pending'
          });
          matchedInThisKey++;
        }
      }
      if (matchedInThisKey > 0) foundKeys.push(`${key} (${matchedInThisKey})`);
    } catch (e) {
      // ข้ามคีย์ที่ไม่สามารถแปลงข้อมูลได้
    }
  }

  // กรองรายการซ้ำตาม ID
  const uniqueMap = new Map();
  extractedItems.forEach(order => {
    if (order && order.id) uniqueMap.set(String(order.id), order);
  });
  const mergedOrders = Array.from(uniqueMap.values());

  if (mergedOrders.length > currentOrders.length) {
    await redis.set('fhs_orders', mergedOrders);
  }

  return { orders: mergedOrders, scannedKeys: allKeys, foundKeys };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const passwords = await getAllPasswords();

  if (!password || String(password) !== passwords.adminPassword) {
    return res.status(401).json({ error: 'รหัสผ่านเข้าสู่ระบบหลังบ้านไม่ถูกต้อง' });
  }

  try {
    if (action === 'login') {
      const accessLogs = (await redis.get('fhs_access_logs')) || [];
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

      await redis.set('fhs_access_logs', accessLogs.slice(0, 50));
    }

    if (action === 'login' || action === 'getAll' || action === 'rescanLegacy') {
      const [{ orders, scannedKeys, foundKeys }, rawTrash, packages, accounts] = await Promise.all([
        deepScanLegacyOrders(action === 'rescanLegacy'),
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
        passwords,
        scanReport: { totalKeys: scannedKeys?.length || 0, foundKeys: foundKeys || [] }
      });
    }

    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const { orders } = await deepScanLegacyOrders(false);
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    if (action === 'moveToTrash') {
      const { orderId } = payload;
      const [{ orders }, rawTrash] = await Promise.all([
        deepScanLegacyOrders(false),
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
      const [{ orders }, rawTrash] = await Promise.all([
        deepScanLegacyOrders(false),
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
