# Sample Outputs Reference

## 1. Sample Georeferenced Detection Record (`outputs/detections.geojson`)
```json
{
  "type": "Feature",
  "geometry": { "type": "Point", "coordinates": [80.2582, 13.0504] },
  "properties": {
    "detection_id": "trk_00001",
    "track_id": 1,
    "class": "person",
    "confidence": 0.91,
    "frame": 12,
    "timestamp": "2026-11-30T08:14:02Z",
    "lat": 13.0504,
    "lon": 80.2582,
    "source": "uav"
  }
}
```

## 2. Sample Monte Carlo Error Budget (`outputs/error_budget.json`)
```json
{
  "target_mean_error_m": 10.0,
  "mean_error_m": 3.27,
  "cep90_m": 5.98,
  "passed": true
}
```

## 3. Sample CAP 1.2 XML Export (`GET /api/export/cap?zoneId=Zone%201`)
```xml
<?xml version="1.0" encoding="UTF-8"?>
<alert xmlns="urn:oasis:names:tc:emergency:cap:1.2">
  <identifier>ISRO-DMSP-Zone-1-demo</identifier>
  <sender>dmsp-command@isro-prototype.local</sender>
  <status>Exercise</status>
  <msgType>Alert</msgType>
  <scope>Public</scope>
  <info>
    <language>en-IN</language>
    <category>Rescue</category>
    <event>Severe Urban Flooding</event>
    <urgency>Immediate</urgency>
    <severity>Extreme</severity>
    <certainty>Observed</certainty>
    <headline>Priority 1 Alert: Zone 1 (FLOOD)</headline>
  </info>
</alert>
```
