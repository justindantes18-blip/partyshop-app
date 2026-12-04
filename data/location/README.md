# Official PSGC snapshot

Production requires `data/location/psgc-2q-2026.json`, normalized only from the Philippine Statistics Authority file `PSGC-2Q-2026-Publication-Datafile.xlsx` (PSGC 2Q 2026, reference date June 30, 2026).

No fallback locations are bundled. If the JSON snapshot is absent or incomplete, the public provider returns `PSGC_DIRECTORY_UNAVAILABLE` and checkout does not accept an unverified structured venue.

The snapshot contract is:

```json
{
  "metadata": {
    "version": "PSGC_2Q_2026",
    "reference_date": "2026-06-30",
    "source": "Philippine Statistics Authority",
    "source_file": "PSGC-2Q-2026-Publication-Datafile.xlsx"
  },
  "provinces": [{ "code": "10-digit official code", "name": "official name" }],
  "cities": [{ "code": "10-digit official code", "name": "official name", "province_code": "10-digit parent code" }],
  "barangays": [{ "code": "10-digit official code", "name": "official name", "city_code": "10-digit parent code", "province_code": "10-digit ancestor code" }]
}
```

Codes and names must be copied from the official workbook. Do not derive, abbreviate, or synthesize them.
