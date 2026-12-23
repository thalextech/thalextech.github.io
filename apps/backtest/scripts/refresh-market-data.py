#!/usr/bin/env python3
"""Refresh canonical hourly Thalex history, preserving existing observations."""
import argparse
import datetime as dt
import os
import time
from pathlib import Path

import pandas as pd
import requests

ROOT = Path(__file__).resolve().parents[1] / 'source-data' / 'thalex'
BASE = 'https://thalex.com/api/v2/public'
INDEX_COLS = ['ts', 'index_price_open', 'index_price_high', 'index_price_low', 'index_price_close']
MARK_COLS = ['ts', 'mark_price_open', 'mark_price_high', 'mark_price_low', 'mark_price_close', 'iv_open', 'iv_high', 'iv_low', 'iv_close', 'tob']


def api(endpoint, **params):
    for attempt in range(7):
        try:
            response = requests.get(f'{BASE}/{endpoint}', params=params, timeout=30)
            response.raise_for_status()
            body = response.json()
            if 'result' not in body:
                raise ValueError(f'{endpoint}: missing result')
            return body['result']
        except (requests.RequestException, ValueError) as exc:
            if attempt == 6:
                raise RuntimeError(f'{endpoint} failed after retries: {exc}') from exc
            time.sleep(min(30, 2 ** attempt))


def prepare(rows, columns):
    frame = pd.DataFrame(rows, columns=columns)
    frame['ts'] = frame['ts'].astype('int64')
    frame['date_time'] = pd.to_datetime(frame['ts'], unit='s', utc=True)
    return frame


def series(result, key):
    if not isinstance(result, dict) or not isinstance(result.get(key), list):
        raise RuntimeError(f'Malformed API response: missing {key} series')
    return result[key]


def save(path, old, new, keys):
    if new.empty:
        raise RuntimeError(f'No new rows for {path.name}; existing file preserved')
    frame = pd.concat([old, new], ignore_index=True) if old is not None else new
    frame = frame.drop_duplicates(keys, keep='last').sort_values(keys).reset_index(drop=True)
    tmp = path.with_suffix('.tmp.parquet')
    try:
        frame.to_parquet(tmp, index=False)
        os.replace(tmp, path)
    finally:
        tmp.unlink(missing_ok=True)
    print(f'{path.name}: {len(frame)} rows, latest {dt.datetime.fromtimestamp(int(frame.ts.max()), dt.timezone.utc).isoformat()}', flush=True)


def refresh(asset, year, month, end):
    start = int(dt.datetime(year, month, 1, tzinfo=dt.timezone.utc).timestamp())
    month_end = int(dt.datetime(year + (month == 12), month % 12 + 1, 1, tzinfo=dt.timezone.utc).timestamp())
    end = min(end, month_end)
    if end <= start:
        return
    index_path = ROOT / f'{asset}USD_index_1h_{year}{month:02}.parquet'
    marks_path = ROOT / f'O{asset}USD_marks_1h_{year}{month:02}.parquet'
    old_index = pd.read_parquet(index_path) if index_path.exists() else None
    old_marks = pd.read_parquet(marks_path) if marks_path.exists() else None
    # Re-fetch the most recent full day, covering corrections and overlap.
    index_from = max(start, int(old_index.ts.max()) - 86400) if old_index is not None and not old_index.empty else start
    marks_from = max(start, int(old_marks.ts.max()) - 86400) if old_marks is not None and not old_marks.empty else start
    rows = series(api('index_price_historical_data', index_name=f'{asset}USD', resolution='1h', **{'from': index_from, 'to': end}), 'index')
    index = prepare(rows, INDEX_COLS)
    index = index[(index.ts >= index_from) & (index.ts < end)]
    names = set()
    for t in range(marks_from, end, 86400):
        instruments = api('all_instruments', time_low=t, underlying=f'{asset}USD', instrument_type='options')
        names.update(item['instrument_name'] for item in instruments)
        time.sleep(0.1)
    if not names:
        raise RuntimeError(f'No {asset} instruments discovered')
    print(f'{asset} {year}-{month:02}: fetching {len(names)} instruments', flush=True)
    frames = []
    for i, name in enumerate(sorted(names), 1):
        records = series(api('mark_price_historical_data', instrument_name=name, resolution='1h', **{'from': marks_from, 'to': end}), 'mark')
        if records:
            f = pd.DataFrame(records, columns=MARK_COLS).drop(columns=['tob'])
            f['instrument_name'] = name
            frames.append(f)
        if i % 100 == 0 or i == len(names):
            print(f'{asset}: {i}/{len(names)} instruments', flush=True)
        time.sleep(0.1)
    if not frames:
        raise RuntimeError(f'No {asset} marks fetched; existing files preserved')
    marks = pd.concat(frames, ignore_index=True)
    marks['ts'] = marks['ts'].astype('int64')
    marks['date_time'] = pd.to_datetime(marks['ts'], unit='s', utc=True)
    marks = marks[(marks.ts >= marks_from) & (marks.ts < end)]
    # Reject incomplete results before replacing either file.
    if index.empty or marks.empty:
        raise RuntimeError(f'Empty {asset} refresh; existing files preserved')
    save(index_path, old_index, index, ['ts'])
    save(marks_path, old_marks, marks, ['instrument_name', 'ts'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--assets', nargs='+', choices=['BTC', 'ETH'], default=['BTC', 'ETH'])
    args = parser.parse_args()
    now = dt.datetime.now(dt.timezone.utc)
    end = int(now.timestamp()) // 3600 * 3600  # exclusive; completed hours only
    for asset in args.assets:
        indexes = sorted(ROOT.glob(f'{asset}USD_index_1h_*.parquet'))
        marks = sorted(ROOT.glob(f'O{asset}USD_marks_1h_*.parquet'))
        if not indexes or not marks:
            raise RuntimeError(f'No existing {asset} index or marks archive')
        token = min(indexes[-1].stem.rsplit('_', 1)[-1], marks[-1].stem.rsplit('_', 1)[-1])
        year, month = int(token[:4]), int(token[4:])
        while (year, month) <= (now.year, now.month):
            refresh(asset, year, month, end)
            year, month = (year + 1, 1) if month == 12 else (year, month + 1)


if __name__ == '__main__':
    main()
