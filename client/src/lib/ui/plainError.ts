/** What to tell a person when something failed: the server's own reason when it is already plain words ("Only owners
 * can…"), otherwise one calm sentence in their language. Never a stack, a status code, a field path or a JSON dump. */
import { ApiError } from '@/utils/api';

type Kind = 'offline' | 'session' | 'access' | 'missing' | 'fields' | 'server' | 'other';

const WORDS: Record<string, Record<Kind, string>> = {
  en: { offline: "Can't reach Aicser. Check the connection and try again.", session: 'Your session ended. Sign in again.',
    access: "You don't have access to this.", missing: "This isn't there any more.",
    fields: "Some details aren't right. Check them and try again.", server: 'Something went wrong on our side. Try again in a moment.',
    other: "That didn't work. Try again." },
  km: { offline: 'មិនអាចភ្ជាប់ទៅ Aicser បានទេ។ ពិនិត្យការតភ្ជាប់ ហើយសាកម្តងទៀត។', session: 'វគ្គរបស់អ្នកបានបញ្ចប់។ សូមចូលម្តងទៀត។',
    access: 'អ្នកមិនមានសិទ្ធិចូលប្រើនេះទេ។', missing: 'វាមិននៅទីនេះទៀតទេ។',
    fields: 'ព័ត៌មានខ្លះមិនត្រឹមត្រូវ។ ពិនិត្យ ហើយសាកម្តងទៀត។', server: 'មានបញ្ហានៅខាងយើង។ សូមសាកម្តងទៀតបន្តិចទៀត។',
    other: 'មិនបានសម្រេចទេ។ សូមសាកម្តងទៀត។' },
  de: { offline: 'Aicser ist nicht erreichbar. Prüfen Sie die Verbindung und versuchen Sie es erneut.', session: 'Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an.',
    access: 'Sie haben keinen Zugriff darauf.', missing: 'Das gibt es nicht mehr.',
    fields: 'Einige Angaben stimmen nicht. Prüfen Sie sie und versuchen Sie es erneut.', server: 'Bei uns ist etwas schiefgelaufen. Versuchen Sie es gleich noch einmal.',
    other: 'Das hat nicht geklappt. Versuchen Sie es erneut.' },
  fr: { offline: 'Impossible de joindre Aicser. Vérifiez la connexion et réessayez.', session: 'Votre session a expiré. Reconnectez-vous.',
    access: "Vous n'avez pas accès à ceci.", missing: "Ceci n'existe plus.",
    fields: 'Certaines informations ne sont pas correctes. Vérifiez-les et réessayez.', server: 'Un problème est survenu de notre côté. Réessayez dans un instant.',
    other: "Ça n'a pas marché. Réessayez." },
  es: { offline: 'No se puede conectar con Aicser. Revisa la conexión e inténtalo de nuevo.', session: 'Tu sesión terminó. Vuelve a iniciar sesión.',
    access: 'No tienes acceso a esto.', missing: 'Esto ya no existe.',
    fields: 'Algunos datos no son correctos. Revísalos e inténtalo de nuevo.', server: 'Algo salió mal de nuestro lado. Inténtalo de nuevo en un momento.',
    other: 'No funcionó. Inténtalo de nuevo.' },
  id: { offline: 'Tidak bisa terhubung ke Aicser. Periksa koneksi lalu coba lagi.', session: 'Sesi Anda berakhir. Masuk lagi.',
    access: 'Anda tidak punya akses ke ini.', missing: 'Ini sudah tidak ada.',
    fields: 'Ada data yang belum benar. Periksa lalu coba lagi.', server: 'Ada masalah di pihak kami. Coba lagi sebentar lagi.',
    other: 'Tidak berhasil. Coba lagi.' },
  ja: { offline: 'Aicser に接続できません。接続を確認して、もう一度お試しください。', session: 'セッションが終了しました。もう一度サインインしてください。',
    access: 'これにはアクセスできません。', missing: 'これはもうありません。',
    fields: '一部の入力が正しくありません。確認して、もう一度お試しください。', server: 'こちら側で問題が起きました。少し待ってからお試しください。',
    other: 'うまくいきませんでした。もう一度お試しください。' },
  zh: { offline: '无法连接 Aicser。请检查网络后重试。', session: '会话已结束，请重新登录。',
    access: '你没有访问权限。', missing: '它已不存在。',
    fields: '部分信息不正确，请检查后重试。', server: '我们这边出了点问题，请稍后再试。',
    other: '没有成功，请重试。' },
  th: { offline: 'เชื่อมต่อ Aicser ไม่ได้ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง', session: 'เซสชันหมดอายุ กรุณาลงชื่อเข้าใช้อีกครั้ง',
    access: 'คุณไม่มีสิทธิ์เข้าถึงส่วนนี้', missing: 'สิ่งนี้ไม่มีอยู่แล้ว',
    fields: 'ข้อมูลบางส่วนไม่ถูกต้อง ตรวจแล้วลองอีกครั้ง', server: 'เกิดปัญหาที่ฝั่งเรา ลองใหม่อีกสักครู่',
    other: 'ไม่สำเร็จ ลองอีกครั้ง' },
  vi: { offline: 'Không kết nối được với Aicser. Kiểm tra kết nối rồi thử lại.', session: 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.',
    access: 'Bạn không có quyền truy cập mục này.', missing: 'Mục này không còn nữa.',
    fields: 'Một số thông tin chưa đúng. Kiểm tra rồi thử lại.', server: 'Có lỗi ở phía chúng tôi. Hãy thử lại sau ít phút.',
    other: 'Không thành công. Hãy thử lại.' },
};

/** Text that reads as a sentence for people, not a system message. */
const SYSTEM = /traceback|exception|\berror:|\bat [\w.<>]+ \(|^\s*[[{]|request failed \(\d+\)|failed to fetch|networkerror|load failed|unexpected token|is not a function|is not defined|cannot read propert|undefined|\bnull\b|status code|zod|→|\bsql\b|stack|errno|econn|timeout of \d+ms/i;

export function isPlain(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 240 && !t.includes('\n') && !SYSTEM.test(t);
}

function lang(): string {
  const l = (typeof document !== 'undefined' && document.documentElement.lang) || 'en';
  return WORDS[l.slice(0, 2)] ? l.slice(0, 2) : 'en';
}

function kindOf(err: unknown): Kind {
  if (err instanceof ApiError) {
    if (err.status === 0) return 'offline';
    if (err.status === 401) return 'session';
    if (err.status === 403) return 'access';
    if (err.status === 404 || err.status === 410) return 'missing';
    if (err.status === 422 || err.status === 400) return 'fields';
    if (err.status >= 500) return 'server';
    return 'other';
  }
  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) return 'offline';
  return 'other';
}

/** One calm sentence for a failure; ``fallback`` (already worded) replaces the generic one when given. */
export function plainError(err: unknown, fallback?: string): string {
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const kind = kindOf(err);
  // The server's own reason, when it is a sentence (a 5xx says nothing a person can act on).
  if (kind !== 'server' && kind !== 'offline' && !(err instanceof ApiError && Array.isArray(err.detail)) && isPlain(message)) return message;
  if (fallback && kind !== 'offline' && kind !== 'session') return fallback;
  return WORDS[lang()][kind];
}
