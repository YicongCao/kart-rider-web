(module
  (memory (export "memory") 2)
  (func $gf3044_gauge_state_size (result i32)
    i32.const	416
  )
  (func $gf3044_a35d60_gauge (param i32) (result i32)
    (local i32  f32  f32  f32  f32  i32)
    i32.const	1
    local.set	1
    local.get	0
    i32.const	1
    i32.store offset=412
    local.get	0
    i64.const	0
    i64.store offset=404
    local.get	0
    f32.load offset=252
    local.set	2
    local.get	0
    f32.load offset=20
    local.set	3
    local.get	0
    f32.load offset=16
    local.set	4
    block
    block
    local.get	0
    f32.load offset=372
    local.tee	5
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=376
    f32.const	0x0p0
    f32.eq
    br_if   	1
    end
    local.get	4
    f32.const	0x0p0
    f32.ge
    i32.eqz
    br_if   	0
    local.get	2
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	0
    f32.load offset=380
    f32.const	0x0p0
    f32.ne
    br_if   	0
    i32.const	0
    local.set	1
    local.get	0
    i32.const	0
    i32.store offset=412
    block
    local.get	0
    f32.load offset=384
    f32.const	0x1p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	0
    i32.const	4
    i32.store offset=408
    local.get	0
    i32.const	1065353216
    i32.store offset=392
    i32.const	0
    return
    end
    local.get	0
    local.get	0
    f32.load offset=388
    local.get	0
    f32.load offset=292
    local.tee	2
    f32.add
    local.tee	4
    f32.store offset=388
    local.get	3
    local.get	3
    local.get	2
    f32.mul
    f32.mul
    local.tee	2
    local.get	2
    f32.add
    local.get	2
    local.get	5
    f32.const	0x0p0
    f32.ne
    select
    local.set	2
    block
    block
    local.get	4
    f32.const	0x1.99999ap-3
    f32.lt
    i32.eqz
    br_if   	0
    local.get	2
    f32.const	0x1.8p1
    f32.mul
    local.set	4
    i32.const	1
    local.set	6
    br      	1
    end
    block
    local.get	4
    f32.const	0x1p-1
    f32.lt
    i32.eqz
    br_if   	0
    local.get	2
    f32.const	0x1.8p0
    f32.mul
    local.set	4
    i32.const	2
    local.set	6
    br      	1
    end
    local.get	2
    local.get	4
    local.get	4
    f32.add
    f32.div
    local.set	4
    i32.const	3
    local.set	6
    end
    local.get	0
    local.get	4
    f32.store offset=404
    local.get	0
    local.get	6
    i32.store offset=408
    local.get	0
    local.get	4
    local.get	0
    f32.load offset=392
    f32.add
    f32.store offset=392
    end
    local.get	1
  )
  (export "gf3044GaugeStateSize" (func $gf3044_gauge_state_size))
  (export "gf3044A35D60Gauge" (func $gf3044_a35d60_gauge))
)
