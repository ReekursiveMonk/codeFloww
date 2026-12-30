import { useEffect, useState } from 'react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export function clockText(now: Date): { time: string; date: string } {
  const hours = now.getHours();
  return {
    time: `${hours % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}${hours < 12 ? 'am' : 'pm'}`,
    date: `${now.getDate()} ${MONTHS[now.getMonth()]}, ${now.getFullYear()}`,
  };
}

/** The local time and date. Ticks only while `running`. */
export function useClock(running = true) {
  const [text, setText] = useState(() => clockText(new Date()));
  useEffect(() => {
    if (!running) return undefined;
    const tick = () => setText((old) => {
      const next = clockText(new Date());
      return next.time === old.time && next.date === old.date ? old : next;
    });
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return text;
}
