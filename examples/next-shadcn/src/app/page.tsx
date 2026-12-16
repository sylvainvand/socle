import { Button } from '@/components/socle/button';

export default function Home() {
  return (
    <main>
      <h1 className="text-4xl text-foreground">Ship faster</h1>
      <p className="text-gray-500">An example page for the audit.</p>
      <Button cta="start_trial" location="hero">Start free trial</Button>
      <Button variant="outline">Watch the demo</Button>
      {/* A link around a measured <button> is one measured click. */}
      <a href="/docs"><Button cta="read_docs" location="hero">Read the docs</Button></a>
    </main>
  );
}
