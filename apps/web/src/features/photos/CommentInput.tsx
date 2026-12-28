import { Smile } from 'lucide-react';
import { useRef, useState } from 'react';
import { Input } from '@/components/ui';

const EMOJIS = [
  '😀 😄 😁 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😋 😎 🤩 🥳',
  '😮 😲 🤯 🥺 😢 😭 😅 😴 🤔 🙄 😏 😬 😡 🤗 🤭 🤫',
  '👍 👎 👏 🙌 🙏 🤝 💪 👌 ✌️ 👋 👀 🫶 ❤️ 🧡 💛 💚',
  '💙 💜 🖤 💔 🔥 🎉 🎂 🎁 🏆 💯 ✨ ⭐ 📸 🎨 🌹 🌻',
  '☀️ 🌈 🌍 🕊️ 🐮 🐶 🐱 🦁 ☕ 🍕 🎵 ⚽ ✅ ❌ ❓ 🇪🇹',
].flatMap((row) => row.split(' '));
const MAX = 500;

/** The comment field with an emoji button. Emojis are normal text, so they are saved like any other comment. */
export function CommentInput({ label, defaultValue, autoFocus }: { label: string; defaultValue?: string; autoFocus?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);

  function insert(emoji: string) {
    const field = input.current;
    if (!field) return;
    const start = field.selectionStart ?? field.value.length;
    const end = field.selectionEnd ?? start;
    // maxLength only limits typing.
    if (field.value.length - (end - start) + emoji.length > MAX) return;
    field.setRangeText(emoji, start, end, 'end');
  }

  return (
    <div className="min-w-0 flex-1">
      <div className="relative">
        <Input
          ref={input}
          name="body"
          placeholder={label}
          aria-label={label}
          defaultValue={defaultValue}
          autoFocus={autoFocus}
          required
          maxLength={MAX}
          className="pr-11"
        />
        <button
          type="button"
          aria-label="Emojis"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="absolute inset-y-0 right-0 cursor-pointer px-3 text-mute"
        >
          <Smile size={18} />
        </button>
      </div>
      {open && (
        <div role="group" aria-label="Choose an emoji" className="mt-2 grid max-h-44 grid-cols-6 overflow-y-auto rounded-xl border border-neutral-300 bg-white p-1 sm:grid-cols-8">
          {EMOJIS.map((emoji) => (
            <button key={emoji} type="button" aria-label={emoji} onClick={() => insert(emoji)} className="cursor-pointer rounded-lg p-1.5 text-xl hover:bg-mist">
              {emoji}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
