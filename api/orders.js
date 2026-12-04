import { put, list, del } from '@vercel/blob';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

export default async function handler(req, res) {
  try {
    // 1. ดึงรายการออเดอร์ทั้งหมดไปแสดงในหน้าแอดมิน (GET)
    if (req.method === 'GET') {
      const { blobs } = await list({ prefix: 'orders/' });
      const orders = await Promise.all(
        blobs.map(async (blob) => {
          const response = await fetch(blob.url);
          return await response.json();
        })
      );
      orders.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      return res.status(200).json({ orders });
    }

    // 2. รับออเดอร์ใหม่จากลูกค้า + บันทึกรูปสลิป (POST)
    if (req.method === 'POST') {
      const order = req.body;
      if (!order || !order.id) {
        return res.status(400).json({ error: 'ข้อมูลออเดอร์ไม่ครบถ้วน' });
      }

      // แปลงรูปสลิป Base64 เก็บเป็นไฟล์ภาพใน Vercel Blob
      if (order.slipBase64 && order.slipBase64.startsWith('data:image/')) {
        const matches = order.slipBase64.match(/^data:(image\/\w+);base64,(.+)$/);
        if (matches) {
          const contentType = matches[1];
          const ext = contentType.split('/')[1] || 'png';
          const buffer = Buffer.from(matches[2], 'base64');
          const slipBlob = await put(`slips/${order.id}.${ext}`, buffer, {
            access: 'public',
            contentType,
          });
          order.slipUrl = slipBlob.url;
          delete order.slipBase64; // ลบ Base64 ออกเพื่อไม่ให้ไฟล์ JSON ใหญ่เกินไป
        }
      }

      order.timestamp = Date.now();
      await put(`orders/${order.id}.json`, JSON.stringify(order), {
        access: 'public',
        contentType: 'application/json',
        addRandomSuffix: false,
      });

      return res.status(200).json({ success: true, order });
    }

    // 3. อัปเดตสถานะ อนุมัติ / ยกเลิกอนุมัติ (PUT)
    if (req.method === 'PUT') {
      const { id, status } = req.body;
      const { blobs } = await list({ prefix: `orders/${id}.json` });
      if (blobs.length === 0) {
        return res.status(404).json({ error: 'ไม่พบออเดอร์' });
      }

      const response = await fetch(blobs[0].url);
      const order = await response.json();
      order.status = status;

      await put(`orders/${id}.json`, JSON.stringify(order), {
        access: 'public',
        contentType: 'application/json',
        addRandomSuffix: false,
      });

      return res.status(200).json({ success: true, order });
    }

    // 4. ลบออเดอร์ (DELETE)
    if (req.method === 'DELETE') {
      const { id } = req.query;
      const { blobs } = await list({ prefix: `orders/${id}.json` });
      for (const blob of blobs) {
        await del(blob.url);
      }
      const { blobs: slipBlobs } = await list({ prefix: `slips/${id}` });
      for (const sBlob of slipBlobs) {
        await del(sBlob.url);
      }
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Vercel API Error:', error);
    return res.status(500).json({ error: error.message });
  }
}
