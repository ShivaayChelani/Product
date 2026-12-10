import { authApi } from '../services/api/auth';
import { apiClient } from '../services/api/client';

jest.mock('../services/api/client', () => ({
  apiClient: {
    post: jest.fn(),
    setToken: jest.fn(async () => undefined),
    setRefreshToken: jest.fn(async () => undefined),
  },
}));

const mockedApiClient = apiClient as jest.Mocked<typeof apiClient>;

describe('authApi response unwrapping & token resilience', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('googleLogin', () => {
    it('handles standard envelope { success: true, data: { requiresLegalAcceptance: true } }', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: { requiresLegalAcceptance: true },
        message: 'Legal acceptance required',
      } as any);

      const res = await authApi.googleLogin({ idToken: 'test-id' });
      expect(res).toEqual({ requiresLegalAcceptance: true });
    });

    it('handles unwrapped { requiresLegalAcceptance: true }', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        requiresLegalAcceptance: true,
      } as any);

      const res = await authApi.googleLogin({ idToken: 'test-id' });
      expect(res).toEqual({ requiresLegalAcceptance: true });
    });

    it('handles standard envelope with session tokens { success: true, data: { accessToken, refreshToken, user } }', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: {
          accessToken: 'test-access-token',
          refreshToken: 'test-refresh-token',
          user: { id: 'u1', email: 'test@example.com', name: 'Test' },
        },
        message: 'Success',
      } as any);

      const res = await authApi.googleLogin({ idToken: 'test-id' });
      expect('accessToken' in res).toBe(true);
      if ('accessToken' in res) {
        expect(res.accessToken).toBe('test-access-token');
        expect(res.refreshToken).toBe('test-refresh-token');
        expect(res.user.id).toBe('u1');
      }
      expect(mockedApiClient.setToken).toHaveBeenCalledWith('test-access-token');
      expect(mockedApiClient.setRefreshToken).toHaveBeenCalledWith('test-refresh-token');
    });

    it('handles token alias when server returns token instead of accessToken', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: {
          token: 'aliased-token',
          user: { id: 'u2', email: 'alias@example.com', name: 'Alias' },
        },
      } as any);

      const res = await authApi.googleLogin({ idToken: 'test-id' });
      expect('accessToken' in res).toBe(true);
      if ('accessToken' in res) {
        expect(res.accessToken).toBe('aliased-token');
      }
      expect(mockedApiClient.setToken).toHaveBeenCalledWith('aliased-token');
    });

    it('throws error when no accessToken/token or legal requirement is returned', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: { user: { id: 'u3' } },
      } as any);

      await expect(authApi.googleLogin({ idToken: 'test-id' })).rejects.toThrow(
        'Google Login succeeded but no access token was returned.',
      );
    });
  });

  describe('login', () => {
    it('unwraps envelope and persists tokens', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: {
          accessToken: 'login-access',
          refreshToken: 'login-refresh',
          user: { id: 'u4', email: 'login@test.com', name: 'User' },
        },
      } as any);

      const res = await authApi.login({ email: 'login@test.com', password: 'Password1!' });
      expect(res.accessToken).toBe('login-access');
      expect(mockedApiClient.setToken).toHaveBeenCalledWith('login-access');
      expect(mockedApiClient.setRefreshToken).toHaveBeenCalledWith('login-refresh');
    });

    it('throws when accessToken is absent', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: {},
      } as any);

      await expect(authApi.login({ email: 'x', password: 'y' })).rejects.toThrow(
        /no access token was returned/i,
      );
    });
  });

  describe('verifyRegisterEmail', () => {
    it('unwraps envelope and stores tokens', async () => {
      mockedApiClient.post.mockResolvedValueOnce({
        success: true,
        data: {
          accessToken: 'verify-token',
          refreshToken: 'verify-refresh',
          user: { id: 'u5' },
        },
      } as any);

      const res = await authApi.verifyRegisterEmail('x@y.com', '12345678');
      expect(res.accessToken).toBe('verify-token');
      expect(mockedApiClient.setToken).toHaveBeenCalledWith('verify-token');
    });
  });
});
