import { useEffect, useRef, useState } from 'react';
import { money } from '../lib/format';

interface AnimatedMoneyProps {
  value: number | null | undefined;
  currency?: string;
  prefix?: string;
  suffix?: string;
  className?: string;
  showSign?: boolean;
  duration?: number;
}

export function AnimatedMoney({
  value,
  currency = 'RD$',
  prefix = '',
  suffix = '',
  className = '',
  showSign = false,
  duration = 380,
}: AnimatedMoneyProps) {
  const target = Number(value) || 0;
  const [displayValue, setDisplayValue] = useState(target);
  const [animClass, setAnimClass] = useState<'amount-bump-up' | 'amount-bump-down' | ''>('');
  const prevTargetRef = useRef(target);
  const animationFrameRef = useRef<number | null>(null);

  useEffect(() => {
    const prev = prevTargetRef.current;
    if (Math.abs(target - prev) < 0.005) return;

    // Detectar si sube o baja para la microinteracción visual
    if (target > prev) {
      setAnimClass('amount-bump-up');
    } else if (target < prev) {
      setAnimClass('amount-bump-down');
    }

    const timer = setTimeout(() => {
      setAnimClass('');
    }, 450);

    // Animación numérica suave con requestAnimationFrame y easeOutCubic
    const startVal = displayValue;
    const diff = target - startVal;
    const startTime = performance.now();

    const animate = (currentTime: number) => {
      const elapsed = currentTime - startTime;
      const progress = Math.min(1, elapsed / duration);
      // Curva de desaceleración suave (easeOutCubic)
      const ease = 1 - Math.pow(1 - progress, 3);
      const current = startVal + diff * ease;
      setDisplayValue(current);

      if (progress < 1) {
        animationFrameRef.current = requestAnimationFrame(animate);
      } else {
        setDisplayValue(target);
        prevTargetRef.current = target;
      }
    };

    animationFrameRef.current = requestAnimationFrame(animate);

    return () => {
      clearTimeout(timer);
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    };
  }, [target, duration]);

  const sign = showSign && displayValue > 0 ? '+' : '';
  const formatted = money(displayValue, currency);

  return (
    <span className={`animated-amount ${animClass} ${className}`.trim()}>
      {prefix}{sign}{formatted}{suffix}
    </span>
  );
}

export default AnimatedMoney;
