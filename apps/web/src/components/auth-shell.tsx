import Link from 'next/link';
import { ReactNode } from 'react';
import { BRAND } from '@/lib/brand';
import { Logo, ThemeToggle } from './theme';

export function AuthShell({ title, subtitle, children, aside }: { title: string; subtitle?: ReactNode; children: ReactNode; aside?: ReactNode }) {
	return (
		<div className="grid min-h-dvh lg:grid-cols-[1fr_1.05fr]">
			<div className="flex flex-col px-6 py-6 sm:px-12">
				<div className="flex items-center justify-between">
					<Link href="/" className="flex items-center gap-2.5">
						<Logo />
						<span className="text-[15px] font-semibold tracking-[-0.01em]">{BRAND.name}</span>
					</Link>
					<ThemeToggle />
				</div>
				<div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center py-12">
					<h1 className="text-[28px] font-semibold tracking-[-0.025em]">{title}</h1>
					{subtitle && <p className="mt-2 text-[14px] text-muted">{subtitle}</p>}
					<div className="mt-8">{children}</div>
				</div>
			</div>
			<div className="relative hidden overflow-hidden border-l border-line bg-surface-2 lg:block">
				<div className="absolute inset-0 opacity-[0.5] [background-image:radial-gradient(var(--line-strong)_1px,transparent_1px)] [background-size:22px_22px]" />
				<div className="relative flex h-full flex-col justify-end p-14">
					{aside ?? (
						<div className="max-w-md">
							<p className="font-display text-[34px] leading-[1.15] tracking-[-0.01em]">{BRAND.tagline}</p>
							<ul className="mt-6 space-y-2 text-[13.5px] text-muted">
								<li>WhatsApp attendance link before every shift</li>
								<li>GPS-verified IN and OUT at your office</li>
								<li>Requests, approvals and reports in one place</li>
							</ul>
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
