import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

const DEFAULT_PACKAGES = [
  { id: 1, name: 'ออกแบบและตัดต่อ เริ่มต้น', price: 1800, isStartingPrice: false, desc: 'เหมาะสำหรับงานด่วนหรืองานชิ้นเดียวที่ต้องการความคมชัดระดับมืออาชีพ เช่น ป้ายแบนเนอร์โฆษณา ภาพโปรโมตสินค้า รีทัชปรับแสงสี หรือตัดต่อคลิปสั้นความยาวไม่เกิน 1 นาที พร้อมใส่ข้อความและซาวด์เอฟเฟกต์พื้นฐาน' },
  { id: 2, name: 'ออกแบบและตัดต่อ ทั่วไป', price: 2500, isStartingPrice: false, desc: 'ยกระดับงานกราฟิกและวิดีโอให้โดดเด่นสะดุดตายิ่งขึ้น รองรับการจัดวางเลย์เอาต์ภาพโฆษณาชุดย่อย ภาพปกคอนเทนต์ หรือตัดต่อคลิปวิดีโอคอนเทนต์ทั่วไป (1–3 นาที) พร้อมซับไตเติล กราฟิกประกอบ และปรับจังหวะการตัดต่อให้ลื่นไหล' },
  { id: 3, name: 'ออกแบบและตัดต่อ มาตรฐาน', price: 3500, isStartingPrice: false, desc: 'ครอบคลุมงานออกแบบและตัดต่อเชิงลึกที่มีรายละเอียดซับซ้อน เช่น อาร์ตเวิร์กแคมเปญการตลาด อินโฟกราฟิก หรือตัดต่อวิดีโอรีวิว/พรีเซนเทชันที่ต้องการคัดเลือกฟุตเทจ ใส่โมชันกราฟิก ทรานซิชัน และมิกซ์เสียงอย่างพิถีพิถัน' },
  { id: 4, name: 'ออกแบบและตัดต่อ พรีเมียม', price: 4000, isStartingPrice: false, desc: 'งานคุณภาพระดับ High-End เน้นดีไซน์เฉพาะตัวและงานตัดต่อขั้นสูง ใส่ลูกเล่นวิชวลเอฟเฟกต์ คัลเลอร์เกรดดิ้ง (Color Grading) ปรับโทนสีและเสียงระดับโปรดักชัน เพื่อสร้างภาพลักษณ์ที่ดูน่าเชื่อถือและแตกต่างให้แบรนด์' },
  { id: 5, name: 'แพ็กเกจเหมางานรายชุด', price: 4500, isStartingPrice: false, desc: 'คุ้มค่าสำหรับลูกค้าที่มีปริมาณงานต่อเนื่องหรือต้องการสั่งทำเป็นเซต (เช่น เซตภาพโฆษณาหลายขนาด หรือคลิปสั้นลงโซเชียลรายสัปดาห์/รายเดือน) คุมโทนดีไซน์และสไตล์การตัดต่อให้เป็นไปในทิศทางเดียวกันทั้งชุด' },
  { id: 6, name: 'แพ็กเกจกำหนดราคาตามตกลง', price: 5000, isStartingPrice: true, desc: 'บริการออกแบบและตัดต่อโปรเจกต์ขนาดใหญ่หรืองานสั่งทำพิเศษตามขอบเขตที่ตกลงร่วมกันในแชท (เช่น วิดีโอโปรโมตองค์กร งานกราฟิกครบวงจร หรืองานเร่งด่วนพิเศษ) ลูกค้าสามารถระบุยอดโอนตามที่ตกลงไว้ได้ตั้งแต่ 5,000 บาทขึ้นไป' }
];

const DEFAULT_ACCOUNTS = {
  acc1: {
    channel: 'TrueMoney Wallet / พร้อมเพย์',
    name: 'ธีรวัฒน์ กงเพชร',
    number: '140-**********-912',
    qrImage: ''
  },
  acc2: {
    bank: 'ธนาคารเกียรตินาคินภัทร (KKP)',
    name: 'ธีรวัฒน์ กงเพชร',
    number: '2065056192'
  }
};

function parseUserAgent(ua = '') {
  let os = 'Desktop PC';
  if (/Windows NT 10\.0/.test(ua)) os = 'Windows 10/11 PC';
  else if (/Windows/.test(ua)) os = 'Windows PC';
  else if (/iPhone/.test(ua)) os = 'iPhone (iOS)';
  else if (/iPad/.test(ua)) os = 'iPad (iPadOS)';
  else if (/Android/.test(ua)) os = 'Android Mobile';
  else if (/Mac OS X/.test(ua)) os = 'Mac / macOS';

  let browser = 'Browser';
  if (/Edg\//.test(ua)) browser = 'Microsoft Edge';
  else if (/Chrome\//.test(ua) && !/Edg\//.test(ua)) browser = 'Google Chrome';
  else if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) browser = 'Safari';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';

  return `${os} • ${browser}`;
}

export default async function handler(req, res) {
  try {
    if (req.method === 'POST') {
      const { action, password, logType, logId } = req.body || {};
      const savedLogsPass = (await redis.get('fhs_logs_password')) || '9988776655';

      if (String(password) !== String(savedLogsPass)) {
        return res.status(401).json({ error: 'รหัสผ่านดูประวัติการเข้าชมไม่ถูกต้อง' });
      }

      if (action === 'getLogs') {
        const [visitorLogs, adminLogs] = await Promise.all([
          redis.get('fhs_visitor_logs'),
          redis.get('fhs_access_logs')
        ]);

        return res.status(200).json({
          success: true,
          visitorLogs: Array.isArray(visitorLogs) ? visitorLogs : [],
          adminLogs: Array.isArray(adminLogs) ? adminLogs : []
        });
      }

      if (action === 'deleteLog') {
        const key = logType === 'admin' ? 'fhs_access_logs' : 'fhs_visitor_logs';
        if (logId === 'ALL') {
          await redis.set(key, []);
        } else {
          const current = (await redis.get(key)) || [];
          const updated = Array.isArray(current) ? current.filter(item => String(item.id) !== String(logId)) : [];
          await redis.set(key, updated);
        }
        return res.status(200).json({ success: true });
      }
    }

    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

    const ua = req.headers['user-agent'] || '';
    const forwarded = req.headers['x-forwarded-for'];
    const ip = forwarded ? forwarded.split(',')[0].trim() : (req.socket?.remoteAddress || 'Unknown IP');
    const nowStr = new Date().toLocaleString('th-TH', {
      timeZone: 'Asia/Bangkok',
      day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }) + ' น.';

    // ดึงข้อมูลทั้งหมดพร้อมกันในรอบเดียว (Parallel)
    let [packages, accounts, rawVisitorLogs] = await Promise.all([
      redis.get('fhs_packages'),
      redis.get('fhs_accounts'),
      redis.get('fhs_visitor_logs')
    ]);

    const writeTasks = [];
    if (!packages) {
      packages = DEFAULT_PACKAGES;
      writeTasks.push(redis.set('fhs_packages', packages));
    }
    if (!accounts) {
      accounts = DEFAULT_ACCOUNTS;
      writeTasks.push(redis.set('fhs_accounts', accounts));
    }

    const visitorLogs = Array.isArray(rawVisitorLogs) ? rawVisitorLogs : [];
    visitorLogs.unshift({
      id: Date.now() + Math.floor(Math.random() * 1000),
      device: parseUserAgent(ua),
      ip,
      time: nowStr
    });
    writeTasks.push(redis.set('fhs_visitor_logs', visitorLogs.slice(0, 50)));

    await Promise.all(writeTasks);

    return res.status(200).json({ packages, accounts });
  } catch (error) {
    return res.status(500).json({ error: 'Database error', details: error.message });
  }
}
