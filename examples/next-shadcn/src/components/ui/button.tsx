// Stand-in for the shadcn/ui Button the site already has.
export function Button(props: React.ComponentProps<'button'> & { variant?: string }) {
  return <button {...props} />;
}
