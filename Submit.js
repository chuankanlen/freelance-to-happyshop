export default function handler(req, res) {
  // ตั้งค่า CORS ให้เรียกข้าม Domain/Host ได้
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  // ตอบกลับ Preflight Request
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const host = req.headers.host;

  // กรณี GET
  if (req.method === 'GET') {
    return res.status(200).json({
      status: 'success',
      message: 'API ทำงานปกติ',
      host: host,
    });
  }

  // กรณี POST
  if (req.method === 'POST') {
    return res.status(201).json({
      status: 'created',
      message: 'ได้รับข้อมูลเรียบร้อย',
      data: req.body,
    });
  }

  // กรณีส่ง Method อื่นที่ไม่รองรับ
  res.setHeader('Allow', ['GET', 'POST']);
  return res.status(405).json({ message: `ไม่รองรับ Method ${req.method}` });
}
