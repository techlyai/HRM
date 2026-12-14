'use client';

import { Eye, EyeOff } from 'lucide-react';
import { InputHTMLAttributes, useState } from 'react';

/**
 * Password box with a show/hide eye. Phone keyboards are told not to capitalise,
 * autocorrect or spell-check, so what is typed is exactly what is sent.
 */
export function PasswordInput({ className = '', ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
	const [show, setShow] = useState(false);
	return (
		<div className="relative">
			<input {...props} type={show ? 'text' : 'password'} autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${className} pr-11`} />
			<button
				type="button"
				onClick={() => setShow((s) => !s)}
				className="absolute inset-y-0 right-0 grid w-11 place-items-center text-muted transition hover:text-ink"
				aria-label={show ? 'Hide password' : 'Show password'}
				aria-pressed={show}
				tabIndex={-1}
			>
				{show ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
			</button>
		</div>
	);
}
