/**
 * Python helper embedded as source so the plugin stays self-contained.
 *
 * It is the only part that touches the GNOME keyring (agy stores its OAuth
 * credential there) and it queries per-account quota through agy's SSH
 * token-file mode, which never changes the real login.
 */
export const PYTHON_SOURCE = `
import json, os, re, shutil, subprocess, sys, time
from datetime import datetime

HOME = os.path.expanduser("~")
STATE_DIR = os.path.join(HOME, ".local", "state", "agy-switch")
CC_SWITCH_DIR = os.path.join(HOME, ".cc-switch")
LEGACY_ACCOUNTS = os.path.join(CC_SWITCH_DIR, "agy_accounts.json")
ACCOUNTS = os.path.join(STATE_DIR, "accounts.json")
CC_SWITCH_DB = os.path.join(CC_SWITCH_DIR, "cc-switch.db")
CC_SWITCH_SETTINGS = os.path.join(CC_SWITCH_DIR, "settings.json")
CACHE = os.path.join(STATE_DIR, "quota.json")
HISTORY = os.path.join(STATE_DIR, "quota-history.json")
HISTORY_MAX_SAMPLES = 2000
HISTORY_RETENTION_MS = 14 * 24 * 60 * 60 * 1000
TOKEN = os.path.join(HOME, ".gemini", "antigravity-cli", "antigravity-oauth-token")
def find_agy():
    override = os.environ.get("AGY_BIN")
    if override and os.path.exists(override):
        return override
    local = os.path.join(HOME, ".local", "bin", "agy")
    if os.path.exists(local):
        return local
    return shutil.which("agy") or local

AGY = find_agy()
SSH_ENV = {
    "SSH_CONNECTION": "1.2.3.4 1234 5.6.7.8 22",
    "SSH_CLIENT": "1.2.3.4 1234 22",
    "SSH_TTY": "/dev/pts/0",
}

if not os.environ.get("DBUS_SESSION_BUS_ADDRESS"):
    os.environ["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=/run/user/%d/bus" % os.getuid()

def read_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return default

def write_json(path, value, mode=None):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(value, fh, ensure_ascii=False, indent=2)
    if mode is not None:
        os.chmod(tmp, mode)
    os.replace(tmp, path)

def sync_cc_switch_provider(email):
    """Best-effort sync of CC Switch's active Agy provider card to match email.

    Only updates when ~/.cc-switch/cc-switch.db exists and has a unique Agy
    provider row whose name matches the email (case-insensitive). Never fails
    the switch if CC Switch is not installed or has custom provider naming.
    """
    if not email or not os.path.exists(CC_SWITCH_DB):
        return {"synced": False, "providerId": None, "reason": "no db"}
    target_id = None
    con = None
    try:
        import sqlite3
        con = sqlite3.connect(CC_SWITCH_DB, timeout=5.0)
        cur = con.cursor()
        rows = cur.execute(
            "SELECT id, is_current FROM providers WHERE app_type = 'agy' AND LOWER(TRIM(name)) = LOWER(?)",
            (email.strip(),),
        ).fetchall()
        if len(rows) != 1:
            return {"synced": False, "providerId": None, "reason": "no unique provider match"}
        target_id, is_current = rows[0]
        if not is_current:
            cur.execute(
                "UPDATE providers SET is_current = CASE WHEN id = ? THEN 1 ELSE 0 END WHERE app_type = 'agy'",
                (target_id,),
            )
            con.commit()
    except Exception as exc:
        return {"synced": False, "providerId": target_id, "reason": str(exc)[:200]}
    finally:
        if con is not None:
            try:
                con.close()
            except Exception:
                pass

    if target_id and os.path.exists(CC_SWITCH_SETTINGS):
        try:
            settings = read_json(CC_SWITCH_SETTINGS, None)
            if isinstance(settings, dict) and settings.get("currentProviderAgy") != target_id:
                settings["currentProviderAgy"] = target_id
                try:
                    mode = os.stat(CC_SWITCH_SETTINGS).st_mode & 0o777
                except Exception:
                    mode = 0o600
                write_json(CC_SWITCH_SETTINGS, settings, mode=mode)
        except Exception:
            pass
    return {"synced": True, "providerId": target_id, "reason": None}

def clean_reset(value):
    ms = to_ms(value)
    return ms if ms and ms > 0 else None

def to_ms(value):
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        return int(value if value > 100000000000 else value * 1000)
    try:
        text = str(value).replace("Z", "+00:00")
        return int(datetime.fromisoformat(text).timestamp() * 1000)
    except Exception:
        return None

def history_sample(usage, at_ms):
    return {
        "at": int(at_ms),
        "five": usage.get("five"),
        "weekly": usage.get("weekly"),
        "fiveReset": clean_reset(usage.get("fiveReset")),
        "weeklyReset": clean_reset(usage.get("weeklyReset")),
        "thirdFive": usage.get("thirdFive"),
        "thirdWeekly": usage.get("thirdWeekly"),
        "thirdFiveReset": clean_reset(usage.get("thirdFiveReset")),
        "thirdWeeklyReset": clean_reset(usage.get("thirdWeeklyReset")),
    }

def record_history(email, usage, at_ms=None):
    if not email or not isinstance(usage, dict):
        return
    values = ("five", "weekly", "thirdFive", "thirdWeekly")
    if not any(usage.get(key) is not None for key in values):
        return
    try:
        now = int(at_ms) if at_ms is not None else int(time.time() * 1000)
        data = read_json(HISTORY, {"accounts": {}})
        if not isinstance(data, dict):
            data = {}
        accounts = data.get("accounts")
        if not isinstance(accounts, dict):
            accounts = {}
        samples = accounts.get(email)
        if not isinstance(samples, list):
            samples = []
        sample = history_sample(usage, now)
        if samples:
            last = samples[-1] if isinstance(samples[-1], dict) else {}
            compare = (
                "five", "weekly", "fiveReset", "weeklyReset",
                "thirdFive", "thirdWeekly", "thirdFiveReset", "thirdWeeklyReset",
            )
            same = all(last.get(key) == sample.get(key) for key in compare)
            last_at = int(last.get("at") or 0)
            if same and now - last_at < 5 * 60 * 1000:
                samples[-1] = sample
            else:
                samples.append(sample)
        else:
            samples.append(sample)
        cutoff = now - HISTORY_RETENTION_MS
        samples = [
            row for row in samples
            if isinstance(row, dict) and int(row.get("at") or 0) >= cutoff
        ][-HISTORY_MAX_SAMPLES:]
        accounts[email] = samples
        data["accounts"] = accounts
        write_json(HISTORY, data)
    except Exception:
        pass

def seed_history_from_cache(cache):
    if os.path.exists(HISTORY):
        return
    accounts = {}
    for email, row in (cache.get("accounts") or {}).items():
        if not isinstance(row, dict):
            continue
        at = to_ms(row.get("at"))
        if not at:
            continue
        values = ("five", "weekly", "thirdFive", "thirdWeekly")
        if not any(row.get(key) is not None for key in values):
            continue
        accounts[email] = [history_sample(row, at)]
    if accounts:
        write_json(HISTORY, {"accounts": accounts})

def load_accounts():
    data = read_json(ACCOUNTS, {})
    accounts = data.get("accounts") if isinstance(data, dict) else None
    if isinstance(accounts, dict) and accounts:
        return accounts
    legacy = read_json(LEGACY_ACCOUNTS, {})
    legacy_accounts = legacy.get("accounts") if isinstance(legacy, dict) else None
    if isinstance(legacy_accounts, dict) and legacy_accounts:
        write_json(ACCOUNTS, legacy, mode=0o600)
        return legacy_accounts
    return {}

def persist_accounts(data):
    write_json(ACCOUNTS, data, mode=0o600)

def import_current_account():
    try:
        cred = read_current_cred()
    except Exception as exc:
        return {"ok": False, "email": None, "added": False, "error": str(exc)[:200]}
    if not isinstance(cred, dict):
        return {"ok": False, "email": None, "added": False, "error": "no current agy credential"}
    email = cred.get("id_token_email") or ""
    email = email.strip().lower()
    if not email:
        return {"ok": False, "email": None, "added": False, "error": "credential has no email"}
    load_accounts()
    data = read_json(ACCOUNTS, {})
    if not isinstance(data, dict):
        data = {}
    accounts = data.get("accounts")
    if not isinstance(accounts, dict):
        accounts = {}
    key = "email:" + email
    existing = accounts.get(key) if isinstance(accounts.get(key), dict) else {}
    added = key not in accounts
    acc = dict(existing)
    acc.setdefault("sub", key)
    acc.setdefault("name", email.split("@")[0])
    acc["email"] = email
    acc["credential"] = cred
    acc["authenticated_at"] = int(time.time())
    acc["requires_reauth"] = False
    accounts[key] = acc
    data["version"] = data.get("version") or 1
    data["accounts"] = accounts
    persist_accounts(data)
    return {"ok": True, "email": email, "added": added, "error": None}

def delete_account(email):
    target = (email or "").strip().lower()
    if not target:
        return {"ok": False, "email": email or "", "error": "email required"}
    load_accounts()
    data = read_json(ACCOUNTS, {})
    if not isinstance(data, dict):
        data = {}
    accounts = data.get("accounts")
    if not isinstance(accounts, dict):
        accounts = {}
    removed = []
    for key, acc in list(accounts.items()):
        if isinstance(acc, dict) and (email_of(acc) or "").strip().lower() == target:
            removed.append((email_of(acc) or email).strip())
            del accounts[key]
    if not removed:
        return {"ok": False, "email": target, "error": "account not found"}
    data["accounts"] = accounts
    persist_accounts(data)
    try:
        cache = read_json(CACHE, {})
        if isinstance(cache, dict) and isinstance(cache.get("accounts"), dict):
            cache_accounts = cache["accounts"]
            changed = False
            for key in list(cache_accounts.keys()):
                if key.strip().lower() == target:
                    del cache_accounts[key]
                    changed = True
            if changed:
                write_json(CACHE, cache)
    except Exception:
        pass
    try:
        history = read_json(HISTORY, {})
        if isinstance(history, dict) and isinstance(history.get("accounts"), dict):
            history_accounts = history["accounts"]
            changed = False
            for key in list(history_accounts.keys()):
                if key.strip().lower() == target:
                    del history_accounts[key]
                    changed = True
            if changed:
                write_json(HISTORY, history)
    except Exception:
        pass
    return {"ok": True, "email": removed[0], "error": None}

def email_of(acc):
    cred = acc.get("credential") or {}
    return cred.get("id_token_email") or acc.get("email")

def tier_info(acc):
    tiers = (acc.get("last_quota") or {}).get("tiers") or []
    info = {
        "five": 0.0, "weekly": 0.0, "fiveReset": None, "weeklyReset": None,
        "thirdFive": 0.0, "thirdWeekly": 0.0, "thirdFiveReset": None, "thirdWeeklyReset": None,
    }
    for tier in tiers:
        name = tier.get("name")
        utilization = float(tier.get("utilization", 100.0))
        reset = clean_reset(tier.get("resetsAt"))
        if name == "agy_gemini_five_hour":
            info["five"] = max(0.0, 100.0 - utilization)
            info["fiveReset"] = reset
        elif name == "agy_gemini_weekly":
            info["weekly"] = max(0.0, 100.0 - utilization)
            info["weeklyReset"] = reset
        elif name == "agy_third_party_five_hour":
            info["thirdFive"] = max(0.0, 100.0 - utilization)
            info["thirdFiveReset"] = reset
        elif name == "agy_third_party_weekly":
            info["thirdWeekly"] = max(0.0, 100.0 - utilization)
            info["thirdWeeklyReset"] = reset
    return info

def tier_remaining(acc):
    info = tier_info(acc)
    return info["five"], info["weekly"]

def parse_usage(text):
    out = {
        "five": None, "weekly": None, "fiveReset": None, "weeklyReset": None,
        "thirdFive": None, "thirdWeekly": None, "thirdFiveReset": None, "thirdWeeklyReset": None,
        "fiveDisabled": False, "weeklyDisabled": False,
        "thirdFiveDisabled": False, "thirdWeeklyDisabled": False,
    }
    for line in (text or "").splitlines():
        low = line.lower()
        if "limit remaining" not in low:
            continue
        if "gemini" in low:
            prefix = ""
        elif "claude" in low or "gpt" in low:
            prefix = "third"
        else:
            continue
        if "five hour" in low:
            key = "five"
        elif "weekly" in low:
            key = "weekly"
        else:
            continue
        if prefix == "third":
            field = "thirdFive" if key == "five" else "thirdWeekly"
            reset_key = "thirdFiveReset" if key == "five" else "thirdWeeklyReset"
        else:
            field = key
            reset_key = "fiveReset" if key == "five" else "weeklyReset"
        if "disabled" in low:
            out[field] = None
            out[field + "Disabled"] = True
            continue
        match = re.search(r"([0-9]+(?:[.][0-9]+)?)%", line)
        if not match:
            continue
        out[field] = float(match.group(1))
        stamp = re.search(r"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:+Z.-]+)", line)
        if stamp:
            out[reset_key] = to_ms(stamp.group(1))
    return out

def agy_usage(env=None, timeout=90):
    try:
        proc = subprocess.run(
            [AGY, "--print", "/usage", "--output-format", "text"],
            capture_output=True, text=True, env=env, timeout=timeout,
        )
        raw = (proc.stdout or "") + (proc.stderr or "")
        parsed = parse_usage(raw)
        has_value = any(parsed.get(key) is not None for key in ("five", "weekly", "thirdFive", "thirdWeekly"))
        has_disabled = any(parsed.get(key) for key in ("fiveDisabled", "weeklyDisabled", "thirdFiveDisabled", "thirdWeeklyDisabled"))
        parsed["ok"] = proc.returncode == 0 and (has_value or has_disabled)
        if parsed["ok"]:
            parsed["error"] = None
        elif raw.strip():
            parsed["error"] = raw.strip().splitlines()[-1][:200]
        else:
            parsed["error"] = "agy usage failed"
        return parsed
    except Exception as exc:
        return {"ok": False, "five": None, "weekly": None, "error": str(exc)[:200]}

def query_quota(cred):
    existed = os.path.exists(TOKEN)
    backup = None
    if existed:
        try:
            with open(TOKEN, "r", encoding="utf-8") as fh:
                backup = fh.read()
        except Exception:
            backup = None
    try:
        os.makedirs(os.path.dirname(TOKEN), exist_ok=True)
        with open(TOKEN, "w", encoding="utf-8") as fh:
            json.dump(cred, fh)
        os.chmod(TOKEN, 0o600)
        env = dict(os.environ)
        env.update(SSH_ENV)
        return agy_usage(env=env)
    finally:
        try:
            if existed and backup is not None:
                with open(TOKEN, "w", encoding="utf-8") as fh:
                    fh.write(backup)
                os.chmod(TOKEN, 0o600)
            elif os.path.exists(TOKEN):
                os.remove(TOKEN)
        except Exception:
            pass

def keyring_item():
    try:
        import secretstorage
    except Exception:
        return None
    try:
        bus = secretstorage.dbus_init()
        for collection in secretstorage.get_all_collections(bus):
            try:
                items = collection.get_all_items()
            except Exception:
                continue
            for item in items:
                try:
                    attrs = item.get_attributes()
                except Exception:
                    continue
                if attrs.get("service") == "gemini" and attrs.get("username") == "antigravity":
                    return item
    except Exception:
        return None
    return None

def read_current_cred():
    item = keyring_item()
    if item is None:
        return None
    return json.loads(item.get_secret().decode())

def write_current_cred(cred):
    item = keyring_item()
    if item is None:
        raise RuntimeError("agy keyring item not found")
    item.set_secret(json.dumps(cred, separators=(",", ":")).encode())

def cache_row(email, usage, cache):
    accounts_cache = cache.setdefault("accounts", {})
    now = datetime.now().isoformat(timespec="seconds")
    accounts_cache[email] = {
        "five": usage.get("five"),
        "weekly": usage.get("weekly"),
        "fiveReset": clean_reset(usage.get("fiveReset")),
        "weeklyReset": clean_reset(usage.get("weeklyReset")),
        "thirdFive": usage.get("thirdFive"),
        "thirdWeekly": usage.get("thirdWeekly"),
        "thirdFiveReset": clean_reset(usage.get("thirdFiveReset")),
        "thirdWeeklyReset": clean_reset(usage.get("thirdWeeklyReset")),
        "fiveDisabled": bool(usage.get("fiveDisabled")),
        "weeklyDisabled": bool(usage.get("weeklyDisabled")),
        "thirdFiveDisabled": bool(usage.get("thirdFiveDisabled")),
        "thirdWeeklyDisabled": bool(usage.get("thirdWeeklyDisabled")),
        "at": now,
    }
    cache["lastProbe"] = now
    write_json(CACHE, cache)
    record_history(email, usage)

def snapshot(refresh_email=None, refresh_all=False):
    cache = read_json(CACHE, {"accounts": {}})
    seed_history_from_cache(cache)
    current = None
    try:
        cred = read_current_cred()
        if cred:
            current = cred.get("id_token_email")
    except Exception:
        current = None
    rows = []
    for key, acc in load_accounts().items():
        email = email_of(acc)
        if not email:
            continue
        cached = (cache.get("accounts") or {}).get(email) or {}
        five = cached.get("five")
        week = cached.get("weekly")
        five_reset = cached.get("fiveReset")
        weekly_reset = cached.get("weeklyReset")
        third_five = cached.get("thirdFive")
        third_weekly = cached.get("thirdWeekly")
        third_five_reset = cached.get("thirdFiveReset")
        third_weekly_reset = cached.get("thirdWeeklyReset")
        five_disabled = bool(cached.get("fiveDisabled"))
        weekly_disabled = bool(cached.get("weeklyDisabled"))
        third_five_disabled = bool(cached.get("thirdFiveDisabled"))
        third_weekly_disabled = bool(cached.get("thirdWeeklyDisabled"))
        at = cached.get("at")
        has_cached = bool(at) or five is not None or five_disabled
        fresh = has_cached
        if not has_cached:
            quota = acc.get("last_quota") or {}
            if quota.get("tiers"):
                info = tier_info(acc)
                five, week = info["five"], info["weekly"]
                five_reset, weekly_reset = info["fiveReset"], info["weeklyReset"]
                third_five, third_weekly = info["thirdFive"], info["thirdWeekly"]
                third_five_reset, third_weekly_reset = info["thirdFiveReset"], info["thirdWeeklyReset"]
                at = quota.get("queriedAt")
                fresh = False
        elif five_reset is None and not five_disabled:
            # older cache rows predate reset tracking; borrow the snapshot
            info = tier_info(acc)
            five_reset, weekly_reset = info["fiveReset"], info["weeklyReset"]
        if third_five is None and not third_five_disabled:
            # cache rows written before third-party tracking existed
            info = tier_info(acc)
            third_five, third_weekly = info["thirdFive"], info["thirdWeekly"]
            third_five_reset, third_weekly_reset = info["thirdFiveReset"], info["thirdWeeklyReset"]
        rows.append({
            "email": email,
            "five": five, "weekly": week, "fiveReset": five_reset, "weeklyReset": weekly_reset,
            "thirdFive": third_five, "thirdWeekly": third_weekly,
            "thirdFiveReset": third_five_reset, "thirdWeeklyReset": third_weekly_reset,
            "fiveDisabled": five_disabled, "weeklyDisabled": weekly_disabled,
            "thirdFiveDisabled": third_five_disabled, "thirdWeeklyDisabled": third_weekly_disabled,
            "addedAt": to_ms(acc.get("authenticated_at")),
            "at": to_ms(at), "fresh": fresh, "acc": acc,
        })
    if refresh_all:
        targets = rows
    elif refresh_email:
        targets = [row for row in rows if row["email"] == refresh_email]
    else:
        targets = []
    for row in targets:
        # The signed-in account is queried through the keyring so it reflects
        # the live session; other accounts use the temporary token file.
        if current and row["email"] == current:
            usage = agy_usage()
        else:
            usage = query_quota(row["acc"]["credential"])
        if usage.get("ok"):
            cache_row(row["email"], usage, cache)
            row["five"] = usage.get("five")
            row["weekly"] = usage.get("weekly")
            row["fiveReset"] = clean_reset(usage.get("fiveReset"))
            row["weeklyReset"] = clean_reset(usage.get("weeklyReset"))
            row["thirdFive"] = usage.get("thirdFive")
            row["thirdWeekly"] = usage.get("thirdWeekly")
            row["thirdFiveReset"] = clean_reset(usage.get("thirdFiveReset"))
            row["thirdWeeklyReset"] = clean_reset(usage.get("thirdWeeklyReset"))
            row["fiveDisabled"] = bool(usage.get("fiveDisabled"))
            row["weeklyDisabled"] = bool(usage.get("weeklyDisabled"))
            row["thirdFiveDisabled"] = bool(usage.get("thirdFiveDisabled"))
            row["thirdWeeklyDisabled"] = bool(usage.get("thirdWeeklyDisabled"))
            row["at"] = to_ms(datetime.now().isoformat(timespec="seconds"))
            row["fresh"] = True
    for row in rows:
        row.pop("acc", None)
    return {"current": current, "accounts": rows, "lastProbe": to_ms(cache.get("lastProbe"))}

def do_switch_fast(email):
    target = None
    for key, acc in load_accounts().items():
        if email_of(acc) == email:
            target = acc
            break
    if target is None:
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": "account not found"}
    try:
        original = read_current_cred()
    except Exception as exc:
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": str(exc)[:200]}
    try:
        write_current_cred(target["credential"])
        landed = None
        try:
            cred = read_current_cred()
            landed = cred.get("id_token_email") if cred else None
        except Exception:
            landed = None
        if landed == email:
            sync_cc_switch_provider(landed)
            return {"ok": True, "current": landed, "five": None, "weekly": None, "error": None}
        if original is not None:
            write_current_cred(original)
        return {"ok": False, "current": landed, "five": None, "weekly": None, "error": "keyring write did not take effect"}
    except Exception as exc:
        try:
            if original is not None:
                write_current_cred(original)
        except Exception:
            pass
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": str(exc)[:200]}

def do_switch(email):
    target = None
    for key, acc in load_accounts().items():
        if email_of(acc) == email:
            target = acc
            break
    if target is None:
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": "account not found"}
    try:
        original = read_current_cred()
    except Exception as exc:
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": str(exc)[:200]}
    try:
        write_current_cred(target["credential"])
        time.sleep(1)
        usage = agy_usage()
        landed = None
        try:
            cred = read_current_cred()
            landed = cred.get("id_token_email") if cred else None
        except Exception:
            landed = None
        if usage.get("ok") and landed == email:
            sync_cc_switch_provider(landed)
            cache = read_json(CACHE, {"accounts": {}})
            cache_row(email, usage, cache)
            return {"ok": True, "current": landed, "five": usage["five"], "weekly": usage["weekly"], "error": None}
        if original is not None:
            write_current_cred(original)
        return {"ok": False, "current": landed, "five": usage.get("five"), "weekly": usage.get("weekly"), "error": usage.get("error") or "verification failed"}
    except Exception as exc:
        try:
            if original is not None:
                write_current_cred(original)
        except Exception:
            pass
        return {"ok": False, "current": None, "five": None, "weekly": None, "error": str(exc)[:200]}

def current_email():
    email = None
    try:
        cred = read_current_cred()
        if cred:
            email = cred.get("id_token_email")
    except Exception:
        email = None
    known = []
    for acc in load_accounts().values():
        addr = email_of(acc)
        if addr:
            known.append(addr)
    return {"current": email, "knownAccounts": known}

def current_status():
    usage = agy_usage()
    email = None
    try:
        cred = read_current_cred()
        if cred:
            email = cred.get("id_token_email")
    except Exception:
        email = None
    return {
        "current": email,
        "five": usage.get("five"),
        "weekly": usage.get("weekly"),
        "fiveReset": to_ms(usage.get("fiveReset")),
        "weeklyReset": to_ms(usage.get("weeklyReset")),
        "ok": bool(usage.get("ok")),
        "error": usage.get("error"),
    }

def best_candidates(email, excluded=None):
    excluded = set(excluded or [])
    rows = []
    for key, acc in load_accounts().items():
        candidate = email_of(acc)
        if not candidate or candidate == email or candidate in excluded:
            continue
        if acc.get("requires_reauth"):
            continue
        token = (acc.get("credential") or {}).get("token") or {}
        if not token.get("refresh_token"):
            continue
        five, week = tier_remaining(acc)
        rows.append((week, five, candidate, acc))
    rows.sort(reverse=True)
    return rows

def autoswitch(excluded=None):
    status = current_status()
    low5 = status["ok"] and status["five"] is not None and status["five"] <= 1.0
    loww = status["ok"] and status["weekly"] is not None and status["weekly"] <= 5.0
    if not (low5 or loww):
        return {"switched": False, "reason": "quota ok", "from": status["current"], "to": None, "five": status["five"], "weekly": status["weekly"], "error": None}
    cache = read_json(CACHE, {"accounts": {}})
    best = None
    for week_hint, five_hint, candidate, acc in best_candidates(status["current"], excluded):
        usage = query_quota(acc["credential"])
        if not usage.get("ok"):
            continue
        cache_row(candidate, usage, cache)
        five = usage.get("five") or 0
        week = usage.get("weekly") or 0
        if five >= 10 and week >= 5:
            score = (five, week)
            if best is None or score > best[0]:
                best = (score, candidate, usage)
    if best is None:
        return {"switched": False, "reason": "no usable candidate (live check)", "from": status["current"], "to": None, "five": status["five"], "weekly": status["weekly"], "error": None}
    candidate = best[1]
    result = do_switch(candidate)
    if result["ok"]:
        return {"switched": True, "reason": None, "from": status["current"], "to": candidate, "five": result["five"], "weekly": result["weekly"], "error": None}
    return {"switched": False, "reason": result.get("error") or "switch failed", "from": status["current"], "to": None, "five": status["five"], "weekly": status["weekly"], "error": result.get("error")}

def multiplier_from_plan_tier(tier):
    if not tier:
        return None
    low = str(tier).lower()
    match = re.search(r"([0-9]+(?:[.][0-9]+)?)\\s*x", low)
    if match:
        value = float(match.group(1))
        return int(value) if value.is_integer() else value
    if "ultra" in low:
        return 20
    if "pro" in low or "plus" in low:
        return 1
    return None

def plan_probe(email):
    import pty, select, tempfile
    target = None
    for acc in load_accounts().values():
        if email_of(acc) == email:
            target = acc
            break
    if target is None:
        return {"ok": False, "tier": None, "multiplier": None, "error": "account not found"}
    cred = target.get("credential")
    if not cred:
        return {"ok": False, "tier": None, "multiplier": None, "error": "credential missing"}
    tmp = tempfile.mkdtemp(prefix="agy-plan-probe-")
    home = os.path.join(tmp, "home")
    agdir = os.path.join(home, ".gemini", "antigravity-cli")
    payload_path = os.path.join(tmp, "payload.json")
    master = None
    slave = None
    proc = None
    try:
        os.makedirs(agdir, exist_ok=True)
        token_path = os.path.join(agdir, "antigravity-oauth-token")
        with open(token_path, "w", encoding="utf-8") as fh:
            json.dump(cred, fh)
        os.chmod(token_path, 0o600)
        with open(os.path.join(agdir, "settings.json"), "w", encoding="utf-8") as fh:
            json.dump(
                {"statusLine": {"type": "command", "command": "cat > " + payload_path}},
                fh,
            )
        env = dict(os.environ)
        env.update({
            "HOME": home,
            "ANTIGRAVITY_HOME": agdir,
            "SSH_CONNECTION": "1.2.3.4 1234 5.6.7.8 22",
            "SSH_CLIENT": "1.2.3.4 1234 22",
            "SSH_TTY": "/dev/pts/0",
            "TERM": "xterm-256color",
        })
        master, slave = pty.openpty()
        proc = subprocess.Popen(
            [AGY],
            cwd="/tmp",
            env=env,
            stdin=slave,
            stdout=slave,
            stderr=slave,
            close_fds=True,
        )
        os.close(slave)
        slave = None
        deadline = time.time() + 20.0
        tier = None
        while time.time() < deadline:
            ready, _, _ = select.select([master], [], [], 0.2)
            if ready:
                try:
                    os.read(master, 65536)
                except OSError:
                    break
            if os.path.exists(payload_path):
                try:
                    with open(payload_path, "r", encoding="utf-8") as fh:
                        payload = json.load(fh)
                except Exception:
                    payload = None
                if isinstance(payload, dict) and payload.get("plan_tier"):
                    tier = str(payload["plan_tier"])
                    break
            if proc.poll() is not None:
                break
        if not tier:
            return {
                "ok": False,
                "tier": None,
                "multiplier": None,
                "error": "plan_tier not reported",
            }
        return {
            "ok": True,
            "tier": tier,
            "multiplier": multiplier_from_plan_tier(tier),
            "error": None,
        }
    except Exception as exc:
        return {
            "ok": False,
            "tier": None,
            "multiplier": None,
            "error": str(exc)[:200],
        }
    finally:
        try:
            if master is not None:
                try:
                    os.write(master, b"\\x03")
                except Exception:
                    pass
                time.sleep(0.1)
        except Exception:
            pass
        try:
            if proc is not None:
                proc.terminate()
                try:
                    proc.wait(timeout=1)
                except Exception:
                    proc.kill()
        except Exception:
            pass
        try:
            if master is not None:
                os.close(master)
        except Exception:
            pass
        try:
            if slave is not None:
                os.close(slave)
        except Exception:
            pass
        shutil.rmtree(tmp, ignore_errors=True)

def main():
    command = sys.argv[1] if len(sys.argv) > 1 else "snapshot"
    if command == "snapshot":
        result = snapshot()
    elif command == "refresh":
        target = sys.argv[2] if len(sys.argv) > 2 else "all"
        result = snapshot(refresh_all=(target == "all"), refresh_email=None if target == "all" else target)
    elif command == "switch":
        result = do_switch(sys.argv[2])
    elif command == "switch_fast":
        result = do_switch_fast(sys.argv[2])
    elif command == "current_email":
        result = current_email()
    elif command == "sync_cc_switch":
        result = sync_cc_switch_provider(sys.argv[2] if len(sys.argv) > 2 else "")
    elif command == "status":
        result = current_status()
    elif command == "autoswitch":
        excluded = []
        if len(sys.argv) > 2 and sys.argv[2]:
            excluded = [item for item in sys.argv[2].split(",") if item]
        result = autoswitch(excluded)
    elif command == "plan_probe":
        result = plan_probe(sys.argv[2] if len(sys.argv) > 2 else "")
    elif command == "import_current":
        result = import_current_account()
    elif command == "delete_account":
        result = delete_account(sys.argv[2] if len(sys.argv) > 2 else "")
    else:
        result = {"error": "unknown command"}
    print(json.dumps(result))

main()
`;
