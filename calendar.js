// Same 365-day year as monthlyClimate and solarPosition. No host timezone or leap days.
const monthEnds = [31,59,90,120,151,181,212,243,273,304,334,365];
const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const seasons = {zh:['冬季','春季','夏季','秋季'], en:['Winter','Spring','Summer','Autumn']};

export function modelCalendar(startDay = 240, elapsedDays = 0, south = false, language = 'en') {
  const ordinal = 1 + (Math.floor(startDay - 1 + elapsedDays) % 365 + 365) % 365;
  const index = monthEnds.findIndex(end => ordinal <= end);
  const day = ordinal - (monthEnds[index - 1] ?? 0);
  const month = index + 1;
  const season = seasons[language][(Math.floor(month / 3) + (south ? 2 : 0)) % 4];
  const date = language === 'zh' ? `${month}月${day}日` : `${months[index]} ${day}`;
  return {month, day, season, label:date + ' · ' + season};
}
