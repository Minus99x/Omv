#!/usr/bin/env python3
"""Only OmegaVault's changed pytoniq-core to libsodium integration boundary."""
import importlib.metadata as md
import importlib.util
import json
from nacl.public import PrivateKey
from nacl.exceptions import RuntimeError as NaClRuntimeError
from pytoniq_core.crypto.ciphers import get_shared_key

assert md.version("pytoniq-core")=="0.1.46"
assert md.version("PyNaCl")=="1.6.2"
assert importlib.util.find_spec("x25519") is None
a,b=PrivateKey.generate(),PrivateKey.generate()
ab=get_shared_key(bytes(a),bytes(b.public_key))
ba=get_shared_key(bytes(b),bytes(a.public_key))
assert len(ab)==32 and ab==ba
rejected=[]
for name,public_key in [("low-order-zero",bytes(32)),("invalid-length",bytes(31))]:
    try: get_shared_key(bytes(a),public_key)
    except (NaClRuntimeError,ValueError,TypeError) as e: rejected.append({"case":name,"error":str(e)})
    else: raise AssertionError(name+" was accepted")
print("OMEGAVAULT_TON_NATIVE_HELPER_CHECK "+json.dumps({"disposableSharedKeyAgreement":True,"unlicensedDependencyAbsent":True,"negative":rejected}))
