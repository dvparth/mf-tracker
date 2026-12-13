import { beforeEach, describe, expect, test, vi } from 'vitest';
import axios from 'axios';

import { fetchSchemeDataUsingAdapter } from '../mfAdapters';

vi.mock('axios', () => ({
    default: {
        get: vi.fn()
    }
}));

vi.mock('../../config/env', () => ({
    BACKEND_URL: 'https://backend.example'
}));

describe('frontend scheme data requests', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test('single requests use the standard backend endpoint without provider controls', async () => {
        axios.get.mockResolvedValue({
            data: {
                schemeCode: '123',
                source: 'mfapi',
                data: {
                    entries: [{ date: '01-10-2025', nav: '100' }],
                    meta: { scheme_name: 'Example Fund' },
                    source: 'mfapi'
                }
            }
        });

        await fetchSchemeDataUsingAdapter({ scheme_code: '123' });

        expect(axios.get).toHaveBeenCalledWith(
            'https://backend.example/api/mf/123'
        );
    });

    test('batch requests use the standard endpoint without provider controls', async () => {
        axios.get.mockResolvedValue({
            data: [
                { schemeCode: '123', data: { entries: [] } },
                { schemeCode: '456', data: { entries: [] } }
            ]
        });

        await fetchSchemeDataUsingAdapter([
            { scheme_code: '123' },
            { scheme_code: '456' }
        ]);

        expect(axios.get).toHaveBeenCalledWith(
            'https://backend.example/api/mf/123,456'
        );
    });
});
