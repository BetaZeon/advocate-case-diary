'use client';
import { useState } from 'react';
import { useClientValue } from '@/lib/use-client-value';
import { Type } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export const TEXT_SCALE_KEY = 'cms.textScale';
const OPTIONS = [
  { value: 'normal', label: 'Normal' },
  { value: 'large', label: 'Large' },
  { value: 'xlarge', label: 'Extra large' },
] as const;
type Scale = (typeof OPTIONS)[number]['value'];

function readScale(): Scale {
  try {
    const v = window.localStorage.getItem(TEXT_SCALE_KEY);
    return v === 'large' || v === 'xlarge' ? v : 'normal';
  } catch {
    return 'normal';
  }
}

/** "Text size" control (MASTER.md §6): Normal / Large / Extra large → html font-size 112.5% / 125% / 137.5%. */
export function TextSizeControl() {
  const stored = useClientValue(readScale, 'normal' as Scale);
  const [picked, setScale] = useState<Scale | null>(null);
  const scale = picked ?? stored;
  const apply = (v: string) => {
    const next = (OPTIONS.find((o) => o.value === v)?.value ?? 'normal') as Scale;
    setScale(next);
    const el = document.documentElement;
    el.classList.remove('text-scale-large', 'text-scale-xlarge');
    if (next !== 'normal') el.classList.add(`text-scale-${next}`);
    try {
      window.localStorage.setItem(TEXT_SCALE_KEY, next);
    } catch {
      /* private mode */
    }
  };
  const current = OPTIONS.find((o) => o.value === scale)?.label ?? 'Normal';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="px-3" aria-label={`Text size: ${current}`}>
          <Type />
          <span className="hidden md:inline">Text size</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Text size</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={scale} onValueChange={apply}>
          {OPTIONS.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
