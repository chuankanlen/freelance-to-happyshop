import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

function generateOrderId() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = 'FLH-';
  for (let i = 0; i < 6; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { packageId, customAmount, accountUsed, slipBase64 } = req.body;

    if (!slipBase64) {
      return res.status(400).json({ error: 'กรุณาแนบหลักฐานสลิปการโอนเงิน' });
    }

    const packages = (await redis.get('fhs_packages')) || [];
    const accounts = (await redis.get('fhs_accounts')) || {};
    const selectedPkg = packages.find(p => p.id === Number(packageId));

    if (!selectedPkg) {
      return res.status(400).json({ error: 'ไม่พบแพ็กเกจที่เลือก' });
    }

    let finalAmount = Number(selectedPkg.price);
    if (selectedPkg.isStartingPrice) {
      const parsedCustom = Number(customAmount);
      if (!parsedCustom || parsedCustom < selectedPkg.price) {
        return res.status(400).json({ error: `ยอดโอนขั้นต่ำสำหรับแพ็กเกจนี้คือ ${selectedPkg.price.toLocaleString()} บาท` });
      }
      finalAmount = parsedCustom;
    }

    const orderId = generateOrderId();
    const now = new Date().toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    }) + ' น.';

    const acc1Label = `บัญชีที่ 1 (${accounts.acc1?.channel || 'TrueMoney Wallet / พร้อมเพย์'})`;
    const acc2Label = `บัญชีที่ 2 (${accounts.acc2?.bank || 'ธนาคารเกียรตินาคินภัทร (KKP)'})`;
    const targetAccountName = accountUsed === 'acc1' ? acc1Label : acc2Label;

    const newOrder = {
      id: orderId,
      createdAt: now,
      timestamp: Date.now(),
      packageName: selectedPkg.name,
      amount: finalAmount,
      accountUsed: targetAccountName,
      slip: slipBase64,
      status: 'pending'
    };

    const orders = (await redis.get('fhs_orders')) || [];
    orders.unshift(newOrder);
    await redis.set('fhs_orders', orders);

    // ส่งรายละเอียดครบถ้วนกลับไปแสดงใน Modal ใบสรุปรายการ
    return res.status(200).json({
      success: true,
      order: {
        id: newOrder.id,
        createdAt: newOrder.createdAt,
        packageName: newOrder.packageName,
        amount: newOrder.amount,
        accountUsed: newOrder.accountUsed
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'เกิดข้อผิดพลาดในการบันทึกข้อมูล' });
  }
}
