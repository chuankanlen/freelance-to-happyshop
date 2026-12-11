import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

// ดึงรหัสผ่านแอดมิน (ค่าเริ่มต้น 0834116117 หรือตั้งใน Vercel Env: ADMIN_PASSWORD)
async function getAdminPassword() {
  const savedPass = await redis.get('fhs_admin_password');
  if (savedPass) return String(savedPass);
  return process.env.ADMIN_PASSWORD || '0834116117';
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { password, action, payload } = req.body;
  const currentPassword = await getAdminPassword();

  // ตรวจสอบรหัสผ่านทุกครั้งที่มีการเรียกใช้งาน API หลังบ้าน
  if (!password || String(password) !== currentPassword) {
    return res.status(401).json({ error: 'รหัสผ่านไม่ถูกต้อง' });
  }

  try {
    // 1. เข้าสู่ระบบ & ดึงข้อมูลทั้งหมด
    if (action === 'login' || action === 'getAll') {
      const orders = (await redis.get('fhs_orders')) || [];
      let trash = (await redis.get('fhs_trash')) || [];
      const packages = (await redis.get('fhs_packages')) || [];
      const accounts = (await redis.get('fhs_accounts')) || {};

      // ลบรายการในถังขยะที่เกิน 24 ชั่วโมงอัตโนมัติ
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
        currentPassword
      });
    }

    // 2. เปลี่ยนสถานะออเดอร์ (อนุมัติ / ยกเลิกอนุมัติ)
    if (action === 'toggleStatus') {
      const { orderId, status } = payload;
      const orders = (await redis.get('fhs_orders')) || [];
      const updated = orders.map(o => o.id === orderId ? { ...o, status } : o);
      await redis.set('fhs_orders', updated);
      return res.status(200).json({ success: true });
    }

    // 3. ย้ายออเดอร์ลงถังขยะ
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

    // 4. กู้คืนจากถังขยะ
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

    // 5. ลบถาวร (เฉพาะรายการ หรือ ล้างถังขยะทั้งหมด)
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

    // 6. บันทึกการตั้งค่าแพ็กเกจทั้ง 6 รายการ
    if (action === 'savePackages') {
      await redis.set('fhs_packages', payload.packages);
      return res.status(200).json({ success: true });
    }

    // 7. บันทึกบัญชีรับเงินและรหัสผ่านใหม่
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
