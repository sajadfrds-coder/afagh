// پرچم کشورها/سرزمین‌ها بر اساس نام انگلیسی (استاندارد ISO 3166-1)
const FLAGS: Record<string, string> = {
  Mexico: '🇲🇽', Brazil: '🇧🇷', Argentina: '🇦🇷', Colombia: '🇨🇴', Peru: '🇵🇪', Chile: '🇨🇱',
  Cuba: '🇨🇺', Venezuela: '🇻🇪', Haiti: '🇭🇹', Guatemala: '🇬🇹', Bolivia: '🇧🇴', Uruguay: '🇺🇾',
  Ecuador: '🇪🇨', Paraguay: '🇵🇾', 'El Salvador': '🇸🇻', Honduras: '🇭🇳', Nicaragua: '🇳🇮',
  'Costa Rica': '🇨🇷', Panama: '🇵🇦', 'Dominican Republic': '🇩🇴', Jamaica: '🇯🇲',
  'Trinidad and Tobago': '🇹🇹', Barbados: '🇧🇧', Bahamas: '🇧🇸', Guyana: '🇬🇾', Suriname: '🇸🇷',
  Belize: '🇧🇿', 'Saint Lucia': '🇱🇨', 'Antigua and Barbuda': '🇦🇬', Dominica: '🇩🇲',
  Grenada: '🇬🇩', 'Saint Kitts and Nevis': '🇰🇳', 'Saint Vincent and the Grenadines': '🇻🇨',
  'Puerto Rico': '🇵🇷', 'French Guiana': '🇬🇫', Guadeloupe: '🇬🇵', Martinique: '🇲🇶',
  'Curaçao': '🇨🇼', Aruba: '🇦🇼', 'Sint Maarten': '🇸🇽', 'Saint-Martin': '🇫🇷',
  'Saint Barthélemy': '🇧🇱', 'Caribbean Netherlands (Bonaire, Sint Eustatius, Saba)': '🇧🇶',
  'Cayman Islands': '🇰🇾', Bermuda: '🇧🇲', Anguilla: '🇦🇮', Montserrat: '🇲🇸',
  'British Virgin Islands': '🇻🇬', 'U.S. Virgin Islands': '🇻🇮', 'Turks and Caicos Islands': '🇹🇨',
  'Falkland Islands (Islas Malvinas)': '🇫🇰',
};

export const getFlag = (nameEn?: string): string => FLAGS[nameEn || ''] || '🌎';
