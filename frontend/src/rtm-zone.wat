(module
  (func (export "intersects") (param $low f64) (param $high f64)
    (param $zoneLow f64) (param $zoneHigh f64) (result i32)
    local.get $low
    local.get $zoneHigh
    f64.le
    local.get $high
    local.get $zoneLow
    f64.ge
    i32.and))
