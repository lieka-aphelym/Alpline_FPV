"""HTTPS for the phone: a small private certificate authority (CA) of your own + a server certificate for this PC.

Why: browsers only allow some features on secure (https) pages: keeping the phone screen on during a live
flight, the radio over USB (Web Serial), installing Alpline as an app. Over plain http://192.168.x.x they are
blocked. Install the CA once on the phone (Android: Settings > Security > Encryption & credentials > Install a
certificate > CA certificate, then pick alpline-ca.crt); from then on the phone trusts this PC's https page.

The CA (cache/tls/ca.*) is made once and kept; the server certificate is remade whenever this PC's network
addresses change (a new hotspot), signed by the same CA, so the phone keeps trusting it.

A phone that trusts a CA trusts whatever it signs. So the CA is limited by "name constraints" to the private network
addresses and to localhost / *.local: even if its key left this computer, it could not pass for a bank or a mail
site on the phone. CAs made before 30 Nov 2026 have no such limit; `limited()` tells, and `renew()` replaces one
(the phone must then install the new one). The keys are readable by their owner only, and backups leave them out.

The CA carries the device's name ("Alpline CA, my-pc"): with Alpline on a PC and on a Raspberry Pi, the phone's list
of certificates showed the same "Alpline local CA (this PC only)" several times, with no way to tell which was which.
`named()` tells whether a CA has its device's name; older ones are offered for renewal on the phone page.
"""
from __future__ import annotations

import datetime as dt
import ipaddress
import json
import os
import re
import socket
from pathlib import Path

from .locations import ROOT
from .brand import APP_NAME

DIR = ROOT / "cache" / "tls"
CA_CRT, CA_KEY = DIR / "alpline-ca.crt", DIR / "ca.key"
SRV_CRT, SRV_KEY, SRV_META = DIR / "server.crt", DIR / "server.key", DIR / "server.json"


def available() -> bool:
    try:
        import cryptography  # noqa: F401
        return True
    except ImportError:
        return False


OLD_CA_NAME = f"{APP_NAME} local CA (this PC only)"        # every CA made before 5 Dec 2026


def device_name() -> str:
    """This computer's network name, as the phone will show it in its list of certificates ("lieka", "DESKTOP-4F2")."""
    name = re.sub(r"[^\w .-]", "", socket.gethostname().split(".")[0]).strip()[:40]
    return name or "this computer"


def ca_name(cert=None) -> str:
    """The CA's name (common name), from this certificate or the one on disk; "" when there is none."""
    from cryptography import x509
    from cryptography.x509.oid import NameOID
    if cert is None:
        if not CA_CRT.exists():
            return ""
        cert = x509.load_pem_x509_certificate(CA_CRT.read_bytes())
    names = cert.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    return str(names[0].value) if names else ""


def named(cert=None) -> bool:
    """Does the CA carry its device's name? False for the old generic name, and when there is no CA on disk."""
    name = ca_name(cert)
    return bool(name) and name != OLD_CA_NAME


def _key():
    from cryptography.hazmat.primitives.asymmetric import ec
    return ec.generate_private_key(ec.SECP256R1())


def _save_key(k, path: Path):
    """Write a private key readable by its owner only (on Linux / a Raspberry Pi: mode 600; Windows keeps files in the
    user's own profile private already)."""
    from cryptography.hazmat.primitives import serialization
    data = k.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.TraditionalOpenSSL,
                           serialization.NoEncryption())
    path.unlink(missing_ok=True)
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_BINARY", 0), 0o600)
    with os.fdopen(fd, "wb") as f:
        f.write(data)


# what the CA may vouch for: the private networks a hotspot or home Wi-Fi uses, loopback, link-local, and names
# that only exist on the local network
LOCAL_NETS = ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "127.0.0.0/8", "169.254.0.0/16")
LOCAL_NAMES = ("localhost", "local")


def _constraints():
    from cryptography import x509
    return x509.NameConstraints(
        permitted_subtrees=[x509.DNSName(n) for n in LOCAL_NAMES] + [x509.IPAddress(ipaddress.ip_network(n)) for n in LOCAL_NETS],
        excluded_subtrees=None)


def limited(cert=None) -> bool:
    """Does the CA (this one, or the one on disk) carry the local-only limit? False when there is none on disk."""
    from cryptography import x509
    if cert is None:
        if not CA_CRT.exists():
            return False
        cert = x509.load_pem_x509_certificate(CA_CRT.read_bytes())
    try:
        cert.extensions.get_extension_for_class(x509.NameConstraints)
        return True
    except x509.ExtensionNotFound:
        return False


def renew(ips) -> tuple:
    """Replace the CA (and the server certificate) by a new, limited one. The phone must install it again."""
    for f in (CA_CRT, CA_KEY, SRV_CRT, SRV_KEY, SRV_META):
        f.unlink(missing_ok=True)
    return ensure(ips)


def local_only(ips) -> list:
    """The addresses a limited CA may vouch for. Any other (a VPN's 100.x, a public address) in the certificate
    would make the phone refuse the whole certificate, so they are left out of it."""
    nets = [ipaddress.ip_network(n) for n in LOCAL_NETS]
    return [i for i in ips if any(ipaddress.ip_address(i) in n for n in nets)]


def _load_key(path: Path):
    from cryptography.hazmat.primitives import serialization
    return serialization.load_pem_private_key(path.read_bytes(), password=None)


def _ca():
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.x509.oid import NameOID
    if CA_CRT.exists() and CA_KEY.exists():
        return x509.load_pem_x509_certificate(CA_CRT.read_bytes()), _load_key(CA_KEY)
    DIR.mkdir(parents=True, exist_ok=True)
    key = _key()
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"{APP_NAME} CA, {device_name()}")])
    now = dt.datetime.now(dt.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - dt.timedelta(days=1))
            .not_valid_after(now + dt.timedelta(days=3650))
            .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
            .add_extension(x509.KeyUsage(digital_signature=True, key_cert_sign=True, crl_sign=True, content_commitment=False,
                                         key_encipherment=False, data_encipherment=False, key_agreement=False,
                                         encipher_only=False, decipher_only=False), critical=True)
            .add_extension(_constraints(), critical=True)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), critical=False)
            .sign(key, hashes.SHA256()))
    _save_key(key, CA_KEY)
    CA_CRT.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    return cert, key


def ensure(ips) -> tuple:
    """(certfile, keyfile) for https on these IPv4 addresses (+ localhost); remade when they change."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID
    ca_cert, ca_key = _ca()
    ips = sorted(set(ips) | {"127.0.0.1"})
    if limited(ca_cert):
        ips = local_only(ips)
    try:
        meta = json.loads(SRV_META.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        meta = {}
    now = dt.datetime.now(dt.timezone.utc)
    if (meta.get("ips") == ips and SRV_CRT.exists() and SRV_KEY.exists()
            and dt.datetime.fromisoformat(meta.get("until", "2000-01-01T00:00:00+00:00")) > now + dt.timedelta(days=7)):
        return str(SRV_CRT), str(SRV_KEY)
    key = _key()
    until = now + dt.timedelta(days=397)                 # browsers refuse server certificates valid for longer
    san = [x509.DNSName("localhost")] + [x509.IPAddress(ipaddress.ip_address(i)) for i in ips]
    cert = (x509.CertificateBuilder()
            .subject_name(x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, f"{APP_NAME} on {device_name()}")]))
            .issuer_name(ca_cert.subject).public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(days=1)).not_valid_after(until)
            .add_extension(x509.SubjectAlternativeName(san), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
            .sign(ca_key, hashes.SHA256()))
    _save_key(key, SRV_KEY)
    SRV_CRT.write_bytes(cert.public_bytes(serialization.Encoding.PEM) + CA_CRT.read_bytes())   # chain: server + CA
    SRV_META.write_text(json.dumps({"ips": ips, "until": until.isoformat()}), encoding="utf-8")
    return str(SRV_CRT), str(SRV_KEY)
