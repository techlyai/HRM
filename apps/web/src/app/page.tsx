import { ArrowRight, Fingerprint, MapPin, MessageCircle, ShieldCheck, BarChart3, Users } from 'lucide-react';
import Link from 'next/link';
import { Logo, ThemeToggle } from '@/components/theme';
import { BRAND } from '@/lib/brand';

const features = [
	{ icon: MessageCircle, title: 'WhatsApp attendance', text: 'Every employee gets a secure, one-time link minutes before their shift. One tap opens the punch screen.' },
	{ icon: MapPin, title: 'Verified geofencing', text: 'Punches are accepted only inside your office radius, with layered checks and a confidence score on every entry.' },
	{ icon: ShieldCheck, title: 'Granular permissions', text: 'The MD controls exactly what each manager can see and do, enforced on the server and fully audited.' },
	{ icon: Users, title: 'Onboarding in minutes', text: 'Identity, documents, shift and location in one flow. Employee codes are generated and never reused.' },
	{ icon: Fingerprint, title: 'Optional face check', text: 'Consent-based face verification with an active liveness challenge, encrypted templates and retention limits.' },
	{ icon: BarChart3, title: 'Reports that close the month', text: 'Daily to monthly, by person, department or location. Export to Excel, PDF or CSV.' },
];

export default function Home() {
	return (
		<div className="min-h-dvh">
			<header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
				<div className="flex items-center gap-2.5">
					<Logo />
					<span className="text-[15px] font-semibold tracking-[-0.01em]">{BRAND.name}</span>
				</div>
				<nav className="flex items-center gap-1.5">
					<ThemeToggle />
					<Link href="/login" className="btn btn-ghost btn-sm">Sign in</Link>
					<Link href="/register" className="btn btn-primary btn-sm">Register your business</Link>
				</nav>
			</header>

			<main className="mx-auto max-w-6xl px-6">
				<section className="grid items-center gap-14 pt-16 pb-24 lg:grid-cols-[1.1fr_0.9fr]">
					<div className="rise">
						<div className="eyebrow mb-5">Enterprise HRMS</div>
						<h1 className="text-[44px] leading-[1.04] font-semibold tracking-[-0.035em] sm:text-[60px]">
							Attendance you can <span className="font-display font-normal italic tracking-[-0.01em] text-gold">trust</span>,<br />
							people operations you can run.
						</h1>
						<p className="mt-6 max-w-xl text-[16.5px] leading-relaxed text-muted">
							A private workspace for your business: WhatsApp-triggered GPS attendance, self-service requests, approvals and reports. Your data stays isolated from every other company.
						</p>
						<div className="mt-9 flex flex-wrap gap-3">
							<Link href="/register" className="btn btn-primary h-11 px-5">
								Create your workspace <ArrowRight className="size-4" />
							</Link>
							<Link href="/login" className="btn btn-secondary h-11 px-5">I already have one</Link>
						</div>
					</div>

					<div className="rise relative mx-auto w-full max-w-[340px]" style={{ animationDelay: '120ms' }}>
						<div className="card overflow-hidden rounded-[28px] p-5">
							<div className="flex items-center gap-3">
								<div className="grid size-11 place-items-center rounded-full bg-accent-soft text-[14px] font-semibold text-accent">AR</div>
								<div>
									<div className="text-[14px] font-semibold">Ananya Rao</div>
									<div className="text-[12px] text-muted">EMP0042 · Operations</div>
								</div>
								<span className="ml-auto rounded-full bg-in-soft px-2 py-0.5 text-[11px] font-medium text-in">Inside office</span>
							</div>
							<div className="mt-5 grid gap-2.5">
								<div className="pulse-ring grid h-[88px] place-items-center rounded-2xl bg-in text-[22px] font-semibold tracking-[0.2em] text-white dark:text-[#06140d]">IN</div>
								<div className="grid h-[72px] place-items-center rounded-2xl border border-line bg-surface-2 text-[18px] font-semibold tracking-[0.2em] text-muted">OUT</div>
								<div className="grid h-[60px] place-items-center rounded-2xl border border-line text-[15px] font-semibold tracking-[0.2em]">VIEW</div>
							</div>
							<div className="mt-4 flex items-center justify-between text-[11.5px] text-muted">
								<span>Shift 09:30 – 18:30</span>
								<span className="num">±12 m · 38 m from HQ</span>
							</div>
						</div>
					</div>
				</section>

				<section className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
					{features.map((f) => (
						<div key={f.title} className="bg-surface p-7">
							<f.icon className="size-5 text-gold" strokeWidth={1.75} />
							<h3 className="mt-4 text-[15px] font-semibold tracking-[-0.01em]">{f.title}</h3>
							<p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{f.text}</p>
						</div>
					))}
				</section>
				<footer className="py-12 text-center text-[12.5px] text-muted">
					© {new Date().getFullYear()} {BRAND.name}
				</footer>
			</main>
		</div>
	);
}
