import { FileBarChart, Link2, ShieldCheck, Users } from 'lucide-react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { Button, Card } from '@/components/ui';

const features = [
  { icon: ShieldCheck, title: 'Private by default', text: 'You decide what is public. Shared previews carry no location data.' },
  { icon: Link2, title: 'Links that expire', text: 'Share with a link or QR code, and revoke it at any time.' },
  { icon: Users, title: 'Find people', text: 'Optional face grouping gathers each person’s photos together.' },
  { icon: FileBarChart, title: 'Clear reports', text: 'Views, downloads and storage, exported to PDF or Excel.' },
];

export function Home() {
  return (
    <>
      <section className="-mx-4 -mt-10 bg-[url(/aurora.svg)] bg-cover bg-center px-4 py-28 text-center sm:py-36">
        {['Your moments.', 'Beautifully kept.'].map((line, i) => (
          <motion.h1
            key={line}
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.15, duration: 0.6 }}
            className="text-5xl font-semibold sm:text-7xl"
          >
            {line}
          </motion.h1>
        ))}
        <p className="mx-auto mt-5 max-w-md text-lg text-mute">
          Albums for weddings, exhibitions and friends. Share only what you choose.
        </p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <Button asChild size="lg">
            <Link to="/albums">Get started</Link>
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link to="/explore">Explore albums</Link>
          </Button>
        </div>
      </section>
      <section className="grid gap-5 py-16 sm:grid-cols-2">
        {features.map(({ icon: Icon, title, text }) => (
          <motion.div key={title} initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}>
            <Card className="h-full p-8">
              <Icon className="mb-6 text-accent" size={32} />
              <h2 className="text-2xl font-semibold">{title}</h2>
              <p className="mt-2 text-mute">{text}</p>
            </Card>
          </motion.div>
        ))}
      </section>
    </>
  );
}
