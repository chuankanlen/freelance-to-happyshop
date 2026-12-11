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
    qrImage: '' // เก็บ Base64 รูป QR Code
  },
  acc2: {
    bank: 'ธนาคารเกียรตินาคินภัทร (KKP)',
    name: 'ธีรวัฒน์ กงเพชร',
    number: '2065056192'
  }
};

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    let packages = await redis.get('fhs_packages');
    let accounts = await redis.get('fhs_accounts');

    if (!packages) {
      packages = DEFAULT_PACKAGES;
      await redis.set('fhs_packages', packages);
    }
    if (!accounts) {
      accounts = DEFAULT_ACCOUNTS;
      await redis.set('fhs_accounts', accounts);
    }

    return res.status(200).json({ packages, accounts });
  } catch (error) {
    return res.status(500).json({ error: 'Database error', details: error.message });
  }
}
