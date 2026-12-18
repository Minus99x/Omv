import unittest
from adapter import local_url, verify_receipt


class AdapterTests(unittest.TestCase):
    def test_loopback(self):
        self.assertEqual(local_url('http://127.0.0.1:8080/v1/'), 'http://127.0.0.1:8080/v1')

    def test_remote_rejected(self):
        for url in ('https://api.mainnet.aptoslabs.com/v1', 'http://127.0.0.1.example.com:8080', 'http://127.0.0.1:8080@evil.example'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                local_url(url)

    def test_valid_receipt(self):
        receipt = dict(type='user_transaction', success=True, hash='hash', sender='sender', version='12')
        self.assertIs(verify_receipt(receipt, 'hash', 'sender'), receipt)

    def test_invalid_receipts(self):
        receipt = dict(type='user_transaction', success=True, hash='hash', sender='sender', version='12')
        for change in ({'success': False}, {'hash': 'wrong'}, {'sender': 'wrong'}, {'type': 'pending_transaction'}, {'version': None}, {'success': 1}):
            with self.subTest(change=change), self.assertRaises(RuntimeError):
                verify_receipt(dict(receipt, **change), 'hash', 'sender')


if __name__ == '__main__':
    unittest.main()
