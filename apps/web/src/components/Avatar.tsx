import { userColor } from '@/lib/colors';

export function Avatar({
  userId,
  name,
  online,
  size = 28,
}: {
  userId: string;
  name: string;
  online?: boolean;
  size?: number;
}) {
  return (
    <span
      className="relative inline-flex"
      title={`${name}${online === undefined ? '' : online ? ' · online' : ' · offline'}`}
    >
      <span
        className="inline-flex items-center justify-center rounded-full text-xs font-semibold text-black"
        style={{
          width: size,
          height: size,
          background: userColor(userId),
          opacity: online === false ? 0.35 : 1,
        }}
      >
        {name.slice(0, 1).toUpperCase()}
      </span>
      {online && (
        <span className="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-bg bg-emerald-400" />
      )}
    </span>
  );
}
