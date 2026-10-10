import { describe, expect, it, vi } from 'vitest';
import { AuthFlowError, INVITE_NOTICE, type Account } from '@/auth';
import { SignInController, linkPurpose, type SignInPort } from '@/screens/auth/controller';
import { authErrorText } from '@/screens/auth/messages';
import { returnPath } from '@/screens/auth/SignInScreen';

const ACCOUNT: Account = { id: 'u1', email: 'asha@example.test' };

function fakeFlow(overrides: Partial<SignInPort> = {}): SignInPort {
  return {
    requestEmail: vi.fn(async () => INVITE_NOTICE),
    signUp: vi.fn(async () => INVITE_NOTICE),
    requestReset: vi.fn(async () => INVITE_NOTICE),
    verifyCode: vi.fn(async () => ACCOUNT),
    verifyResetCode: vi.fn(async () => ACCOUNT),
    password: vi.fn(async () => ACCOUNT),
    completeLink: vi.fn(async () => ACCOUNT),
    ...overrides,
  };
}

function setup(
  overrides: Partial<SignInPort> = {},
  setPassword = vi.fn<(id: string, pw: string) => Promise<void>>(async () => undefined),
) {
  const flow = fakeFlow(overrides);
  const controller = new SignInController({ flow, setPassword });
  return { flow, controller, setPassword };
}

describe('sign-in controller (§1.1, §1.11)', () => {
  it('asks for a code by email, always shows the invite notice, then signs in with the code', async () => {
    const { flow, controller } = setup();
    const seen: string[] = [];
    controller.subscribe(() => seen.push(controller.state.step.kind));
    await controller.requestCode('  Asha@Example.test ');
    expect(flow.requestEmail).toHaveBeenCalledWith('Asha@Example.test');
    expect(controller.state.step).toEqual({ kind: 'code', method: 'code', email: 'Asha@Example.test' });
    expect(controller.state.notice).toBe(INVITE_NOTICE);
    expect(controller.state.error).toBeNull();

    await controller.verifyCode('123 456');
    expect(flow.verifyCode).toHaveBeenCalledWith('Asha@Example.test', '123 456');
    expect(controller.state.step).toEqual({ kind: 'done', account: ACCOUNT });
    expect(seen).toContain('code');
  });

  it('shows the same notice whatever the server answered, even when the request failed', async () => {
    const { controller } = setup({ requestEmail: vi.fn(async () => INVITE_NOTICE) });
    await controller.requestCode('stranger@example.test');
    expect(controller.state.notice).toBe(INVITE_NOTICE);
    const failing = setup({ requestReset: vi.fn(async () => Promise.reject(new Error('boom'))) }).controller;
    failing.choose('reset');
    await failing.requestReset('stranger@example.test');
    expect(failing.state.notice).toBe(INVITE_NOTICE);
    expect(failing.state.step.kind).toBe('code');
  });

  it('a wrong code keeps the code step with a generic error', async () => {
    const { controller } = setup({ verifyCode: vi.fn(async () => Promise.reject(new AuthFlowError('invalid_code'))) });
    await controller.requestCode('asha@example.test');
    await controller.verifyCode('000000');
    expect(controller.state.step.kind).toBe('code');
    expect(controller.state.error).toBe(authErrorText(new AuthFlowError('invalid_code'), 'code'));
    expect(controller.state.busy).toBe(false);
  });

  it('signs in with a password and reports a wrong one without saying whether the email exists', async () => {
    const password = vi.fn<SignInPort['password']>(async () => Promise.reject(new AuthFlowError('invalid_credentials')));
    const { controller, flow } = setup({ password });
    controller.choose('password');
    await controller.password('asha@example.test', 'nope');
    expect(controller.state.step).toEqual({ kind: 'start', method: 'password' });
    expect(controller.state.error).toBe('Email or password is incorrect.');
    password.mockResolvedValueOnce(ACCOUNT);
    await controller.password('asha@example.test', 'right');
    expect(flow.password).toHaveBeenLastCalledWith('asha@example.test', 'right');
    expect(controller.state.step).toEqual({ kind: 'done', account: ACCOUNT });
  });

  it('creates a password account: short passwords are refused before any request, then a code confirms', async () => {
    const { controller, flow } = setup();
    controller.choose('signup');
    await controller.signUp('new@example.test', '123');
    expect(flow.signUp).not.toHaveBeenCalled();
    expect(controller.state.error).toMatch(/at least 6 characters/);
    await controller.signUp('new@example.test', 'secret-pw');
    expect(flow.signUp).toHaveBeenCalledWith('new@example.test', 'secret-pw');
    expect(controller.state.step).toEqual({ kind: 'code', method: 'signup', email: 'new@example.test' });
    expect(controller.state.notice).toBe(INVITE_NOTICE);
    await controller.verifyCode('123456');
    expect(flow.verifyCode).toHaveBeenCalledWith('new@example.test', '123456');
    expect(controller.state.step.kind).toBe('done');
  });

  it('resets the password with a code and the new password', async () => {
    const { controller, flow, setPassword } = setup();
    controller.choose('reset');
    await controller.requestReset('asha@example.test');
    expect(controller.state.step).toEqual({ kind: 'code', method: 'reset', email: 'asha@example.test' });
    expect(controller.state.notice).toBe(INVITE_NOTICE);
    await controller.verifyCode('123456', 'abc');
    expect(flow.verifyResetCode).not.toHaveBeenCalled();
    expect(controller.state.error).toMatch(/at least 6 characters/);
    await controller.verifyCode('123456', 'new-secret');
    expect(flow.verifyResetCode).toHaveBeenCalledWith('asha@example.test', '123456');
    expect(setPassword).toHaveBeenCalledWith(ACCOUNT.id, 'new-secret');
    expect(controller.state.step).toEqual({ kind: 'done', account: ACCOUNT });
  });

  it('a new password the server refuses after a reset code leaves the user signed in on the new-password step', async () => {
    const setPassword = vi.fn<(id: string, pw: string) => Promise<void>>(async () =>
      Promise.reject(new AuthFlowError('invalid_credentials')),
    );
    const { controller } = setup({}, setPassword);
    controller.choose('reset');
    await controller.requestReset('asha@example.test');
    await controller.verifyCode('123456', 'new-secret');
    expect(controller.state.step).toEqual({ kind: 'new-password', account: ACCOUNT });
    expect(controller.state.error).toBe(authErrorText(new AuthFlowError('invalid_credentials'), 'new-password'));
    setPassword.mockResolvedValueOnce(undefined);
    await controller.setPassword('better-secret');
    expect(setPassword).toHaveBeenLastCalledWith(ACCOUNT.id, 'better-secret');
    expect(controller.state.step.kind).toBe('done');
  });

  it('completes a sign-in link, and a reset link asks for the new password', async () => {
    const plain = setup();
    await plain.controller.completeLink('http://app.test/auth/callback#access_token=a&refresh_token=b&type=magiclink');
    expect(plain.controller.state.step).toEqual({ kind: 'done', account: ACCOUNT });

    const reset = setup();
    await reset.controller.completeLink('http://app.test/auth/callback#access_token=a&refresh_token=b&type=recovery');
    expect(reset.controller.state.step).toEqual({ kind: 'new-password', account: ACCOUNT });
    await reset.controller.setPassword('new-secret');
    expect(reset.setPassword).toHaveBeenCalledWith(ACCOUNT.id, 'new-secret');
    expect(reset.controller.state.step.kind).toBe('done');
  });

  it('a bad or expired link says so and offers the start step', async () => {
    const { controller } = setup({ completeLink: vi.fn(async () => Promise.reject(new AuthFlowError('invalid_link'))) });
    await controller.completeLink('http://app.test/auth/callback#error=access_denied');
    expect(controller.state.step).toEqual({ kind: 'start', method: 'code' });
    expect(controller.state.error).toMatch(/link is invalid or has expired/);
  });

  it('ignores a second submit while one is running and goes back to the start step', async () => {
    let finish: (v: string) => void = () => undefined;
    const requestEmail = vi.fn(() => new Promise<string>((r) => (finish = r)));
    const { controller } = setup({ requestEmail });
    const first = controller.requestCode('asha@example.test');
    expect(controller.state.busy).toBe(true);
    await controller.requestCode('asha@example.test');
    expect(requestEmail).toHaveBeenCalledTimes(1);
    finish(INVITE_NOTICE);
    await first;
    controller.back();
    expect(controller.state.step).toEqual({ kind: 'start', method: 'code' });
    expect(controller.state.notice).toBeNull();
  });

  it('resends the code with the same request', async () => {
    const { controller, flow } = setup();
    controller.choose('reset');
    await controller.requestReset('asha@example.test');
    await controller.resend();
    expect(flow.requestReset).toHaveBeenCalledTimes(2);
    await controller.requestCode('asha@example.test');
    await controller.resend();
    expect(flow.requestEmail).toHaveBeenCalledTimes(2);
  });

  it('an empty email is refused locally', async () => {
    const { controller, flow } = setup();
    await controller.requestCode('   ');
    expect(flow.requestEmail).not.toHaveBeenCalled();
    expect(controller.state.error).toBe('Enter your email address.');
  });
});

describe('auth messages', () => {
  it('maps flow errors to generic texts', () => {
    expect(authErrorText(new AuthFlowError('offline'), 'code')).toMatch(/Cannot reach the server/);
    expect(authErrorText(new AuthFlowError('rate_limited'), 'password')).toMatch(/Too many attempts/);
    expect(authErrorText(new AuthFlowError('invalid_code'), 'code')).toMatch(/code is wrong or has expired/);
    expect(authErrorText(new Error('x'), 'code')).toBe('Something went wrong. Try again.');
  });

  it('tells a reset link from a sign-in link', () => {
    expect(linkPurpose('http://a.test/auth/callback#access_token=x&type=recovery')).toBe('reset');
    expect(linkPurpose('http://a.test/auth/callback?token_hash=x&type=recovery')).toBe('reset');
    expect(linkPurpose('http://a.test/auth/callback#access_token=x&type=magiclink')).toBe('signin');
    expect(linkPurpose('nonsense')).toBe('signin');
  });

  it('returns to the page that asked for sign-in, never to another site or back to sign-in', () => {
    expect(returnPath({ from: '/reminders?x=1' })).toBe('/reminders?x=1');
    expect(returnPath({ from: 'https://evil.test/' })).toBe('/contacts');
    expect(returnPath({ from: '/signin' })).toBe('/contacts');
    expect(returnPath({ from: '//evil.test/' })).toBe('/contacts');
    expect(returnPath(null)).toBe('/contacts');
  });
});
