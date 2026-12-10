(module
  (memory (export "memory") 2)
  (func $gf3044FrameClockStateSize (result i32)
    i32.const	8
  )
  (func $gf3044FrameClockReset (param i32)
    block
    local.get	0
    i32.eqz
    br_if   	0
    local.get	0
    i64.const	0
    i64.store offset=0
    end
  )
  (func $gf3044FrameClockPush (param i32  f64) (result f64)
    block
    local.get	0
    br_if   	0
    f64.const	0x0p0
    return
    end
    local.get	0
    f64.const	0x1.f4p8
    local.get	1
    f64.const	0x0p0
    local.get	1
    f64.const	0x0p0
    f64.gt
    select
    local.get	0
    f64.load offset=0
    f64.add
    local.tee	1
    local.get	1
    f64.const	0x1.f4p8
    f64.gt
    select
    local.tee	1
    f64.store offset=0
    local.get	1
  )
  (func $gf3044FrameClockTake (param i32  f64) (result f64)
    (local f64  f64  f64)
    f64.const	0x0p0
    local.set	2
    block
    local.get	0
    i32.eqz
    br_if   	0
    f64.const	0x0p0
    local.set	3
    local.get	1
    f64.const	0x0p0
    f64.gt
    i32.eqz
    br_if   	0
    f64.const	0x0p0
    local.set	2
    block
    local.get	0
    f64.load offset=0
    local.tee	4
    f64.const	0x1.12e0be826d695p-30
    f64.gt
    i32.eqz
    br_if   	0
    f64.const	0x0p0
    local.get	4
    local.get	1
    f64.const	0x1p1
    local.get	4
    local.get	4
    f64.const	0x1p1
    f64.gt
    select
    local.tee	2
    local.get	1
    local.get	2
    f64.lt
    select
    local.tee	2
    f64.sub
    local.tee	1
    local.get	1
    f64.const	0x1.12e0be826d695p-30
    f64.lt
    select
    local.set	3
    end
    local.get	0
    local.get	3
    f64.store offset=0
    end
    local.get	2
  )
  (func $gf3044FrameClockPending (param i32) (result f64)
    block
    local.get	0
    br_if   	0
    f64.const	0x0p0
    return
    end
    local.get	0
    f64.load offset=0
  )
  (export "gf3044FrameClockStateSize" (func $gf3044FrameClockStateSize))
  (export "gf3044FrameClockReset" (func $gf3044FrameClockReset))
  (export "gf3044FrameClockPush" (func $gf3044FrameClockPush))
  (export "gf3044FrameClockTake" (func $gf3044FrameClockTake))
  (export "gf3044FrameClockPending" (func $gf3044FrameClockPending))
)
