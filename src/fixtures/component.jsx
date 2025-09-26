// Exercises JSX handling: className in strings, braces, and template literals,
// alongside a dynamic expression that must survive untouched.
export function Badge({ label, active, className }) {
  return (
    <span
      className="inline-flex items-center rounded-full bg-slate-100 px-2 py-1 text-xs"
      title={label}
    >
      <i className={'mr-1 size-2 rounded-full bg-emerald-500'} />
      <b className={`font-semibold tracking-tight`}>{label}</b>
      <s className={clsx('ml-1', active && 'text-red-500')}>{label}</s>
      <u className={className}>{label}</u>
    </span>
  );
}
