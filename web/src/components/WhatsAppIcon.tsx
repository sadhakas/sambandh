import { cn } from '@/lib/utils';

/** The WhatsApp mark: a speech bubble with a handset, in WhatsApp green. `call` adds a small phone badge. */
export function WhatsAppIcon({ className, call = false }: { className?: string; call?: boolean }) {
  return (
    <span aria-hidden className={cn('relative inline-flex size-5 shrink-0 text-[#25d366]', className)}>
      <svg viewBox="0 0 24 24" className="size-full" fill="none">
        <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" fill="currentColor" />
        <path
          fill="#fff"
          d="M16.6 14.2c-.2-.1-1.4-.7-1.6-.8-.2-.1-.4-.1-.5.1l-.7.9c-.1.2-.3.2-.5.1-.7-.3-1.4-.7-2-1.3-.5-.5-1-1.1-1.3-1.7-.1-.2 0-.4.1-.5l.4-.4.3-.4v-.4l-.8-1.8c-.2-.5-.4-.4-.5-.4h-.5c-.2 0-.4.1-.6.3-.5.5-.8 1.2-.8 1.9.1.9.4 1.7.9 2.4 1 1.5 2.3 2.7 3.9 3.4.4.2.9.4 1.3.5.5.2 1.1.2 1.6.1.6-.1 1.2-.5 1.5-1.1.1-.3.2-.7.1-1 0-.1-.2-.2-.4-.3Z"
        />
      </svg>
      {call && (
        <svg viewBox="0 0 24 24" className="absolute -right-1 -bottom-1 size-3 rounded-full bg-background p-[1px] text-foreground" fill="currentColor">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
        </svg>
      )}
    </span>
  );
}
