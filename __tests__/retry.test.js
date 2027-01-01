import axios from 'axios';
import api, { changeSession } from '../src/api/axios';
import { clearAuthTokens } from '../src/services/tokenStorage';

jest.mock('../src/services/tokenStorage', () => ({
  getAuthTokens: jest.fn(async () => ({ accessToken: 'access', refreshToken: 'refresh' })),
  setAuthTokens: jest.fn(),
  clearAuthTokens: jest.fn(),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

const unauthorized = config => Promise.reject({ config, response: { status: 401 } });

test('retry preserves the original JSON body', async () => {
  jest.spyOn(axios, 'post').mockResolvedValue({
    data: { accessToken: 'next', refreshToken: 'rotated' },
  });
  const bodies = [];
  const adapter = async config => {
    bodies.push(JSON.parse(config.data));
    if (bodies.length === 1) {return unauthorized(config);}
    return { status: 200, config, headers: {}, data: {} };
  };
  const payload = { name: 'Tea', price: '12' };
  await api.post('/test', payload, { adapter });
  expect(bodies).toEqual([payload, payload]);
});

test.each([503, 401])('refresh failure %i only clears expired sessions', async status => {
  jest.spyOn(axios, 'post').mockRejectedValue({ response: { status } });
  await expect(api.get('/test', { adapter: unauthorized })).rejects.toBeDefined();
  expect(clearAuthTokens).toHaveBeenCalledTimes(status === 401 ? 1 : 0);
});

test('late unauthorized response cannot replay a write after an account switch', async () => {
  const post = jest.spyOn(axios, 'post');
  const adapter = async config => {
    changeSession();
    return unauthorized(config);
  };
  await expect(api.post('/test', { amount: 1 }, { adapter })).rejects.toThrow('Session changed');
  expect(post).not.toHaveBeenCalled();
});
