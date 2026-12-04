'use client';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/socle/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/socle/dialog';
import { Form, FormControl, FormField, FormItem } from '@/components/socle/form';
import { Input } from '@/components/socle/input';

export default function Contact() {
  const form = useForm({ defaultValues: { email: '' } });
  const onSubmit = async (values: { email: string }) => {
    const res = await fetch('/api/contact', { method: 'POST', body: JSON.stringify(values) });
    if (!res.ok) form.setError('root.server', { message: 'Try again' });
  };
  return (
    <main>
      <Form {...form} name="contact" location="contact_page">
        <form onSubmit={form.handleSubmit(onSubmit)}>
          <FormField control={form.control} name="email" render={({ field }) => (
            <FormItem><FormControl><Input {...field} /></FormControl></FormItem>
          )} />
          <Button type="submit">Send</Button>
        </form>
      </Form>
      <Dialog dialog="book_demo" location="contact_page">
        <DialogTrigger asChild><Button variant="outline">Book a demo</Button></DialogTrigger>
        <DialogContent>
          <form action="/api/newsletter">
            <Input name="email" trackForm="newsletter" location="demo_dialog" />
          </form>
        </DialogContent>
      </Dialog>
    </main>
  );
}
