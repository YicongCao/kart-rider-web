(module
  (memory (export "memory") 2)
  (func $gf3044_state_size (result i32)
    i32.const	372
  )
  (func $gf3044_steer_attenuate (param f32  f32  f32) (result f32)
    (local f32  f64  f64)
    f32.const inf
    local.set	3
    block
    f32.const	0x0p0
    local.get	0
    local.get	1
    f32.div
    local.get	2
    f32.mul
    f32.abs
    f32.sub
    f64.promote_f32
    local.tee	4
    f64.const	0x1.62e42fefa39efp9
    f64.gt
    br_if   	0
    f32.const	0x0p0
    local.set	3
    local.get	4
    f64.const	-0x1.74910d52d3052p9
    f64.lt
    br_if   	0
    local.get	4
    f64.const	0x1.71547652b82fep0
    f64.mul
    f64.const	0x1p-1
    f64.add
    f64.floor
    local.tee	5
    i64.trunc_sat_f64_s
    i64.const	52
    i64.shl
    local.get	4
    local.get	5
    f64.const	-0x1.62e42feep-1
    f64.mul
    f64.add
    local.get	5
    f64.const	-0x1.a39ef35793c76p-33
    f64.mul
    f64.add
    local.tee	4
    f64.const	0x1.ae7f3e733b81fp-45
    f64.mul
    f64.const	0x1.ae7f3e733b81fp-41
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.93974a8c07c9dp-37
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.6124613a86d09p-33
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.1eed8eff8d898p-29
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.ae64567f544e4p-26
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.27e4fb7789f5dp-22
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.71de3a556c734p-19
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.a01a01a01a01ap-16
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.a01a01a01a01ap-13
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.6c16c16c16c17p-10
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.1111111111111p-7
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.5555555555555p-5
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1.5555555555555p-3
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1p-1
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1p0
    f64.add
    local.get	4
    f64.mul
    f64.const	0x1p0
    f64.add
    i64.reinterpret_f64
    i64.add
    f64.reinterpret_i64
    f32.demote_f64
    local.set	3
    end
    local.get	3
  )
  (func $gf3044_steer_update (param i32)
    (local f32  f32  f64  f64)
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    local.set	1
    f32.const inf
    local.set	2
    block
    f32.const	0x0p0
    local.get	0
    f32.load offset=16
    local.get	0
    f32.load offset=72
    f32.div
    local.get	0
    f32.load offset=76
    f32.mul
    f32.abs
    f32.sub
    f64.promote_f32
    local.tee	3
    f64.const	0x1.62e42fefa39efp9
    f64.gt
    br_if   	0
    f32.const	0x0p0
    local.set	2
    local.get	3
    f64.const	-0x1.74910d52d3052p9
    f64.lt
    br_if   	0
    local.get	3
    f64.const	0x1.71547652b82fep0
    f64.mul
    f64.const	0x1p-1
    f64.add
    f64.floor
    local.tee	4
    i64.trunc_sat_f64_s
    i64.const	52
    i64.shl
    local.get	3
    local.get	4
    f64.const	-0x1.62e42feep-1
    f64.mul
    f64.add
    local.get	4
    f64.const	-0x1.a39ef35793c76p-33
    f64.mul
    f64.add
    local.tee	3
    f64.const	0x1.ae7f3e733b81fp-45
    f64.mul
    f64.const	0x1.ae7f3e733b81fp-41
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.93974a8c07c9dp-37
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.6124613a86d09p-33
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.1eed8eff8d898p-29
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.ae64567f544e4p-26
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.27e4fb7789f5dp-22
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.71de3a556c734p-19
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.a01a01a01a01ap-16
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.a01a01a01a01ap-13
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.6c16c16c16c17p-10
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.1111111111111p-7
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.5555555555555p-5
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1.5555555555555p-3
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1p-1
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1p0
    f64.add
    local.get	3
    f64.mul
    f64.const	0x1p0
    f64.add
    i64.reinterpret_f64
    i64.add
    f64.reinterpret_i64
    f32.demote_f64
    local.set	2
    end
    local.get	1
    local.get	2
    f32.mul
    local.set	2
    block
    local.get	0
    f32.load offset=12
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	2
    local.get	0
    f32.load offset=280
    local.tee	1
    f32.mul
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	1
    f32.abs
    local.get	2
    f32.abs
    f32.lt
    i32.eqz
    br_if   	0
    local.get	1
    local.set	2
    end
    local.get	0
    local.get	2
    f32.store offset=276
    local.get	0
    local.get	2
    f32.store offset=280
  )
  (func $gf3044_a39040_surface0 (param i32) (result i32)
    (local i32  i32  f32  f32  f32  i32  f32  f32  f32  f32  f32  f32  i32  f32  i32  f32  f32  f32)
    i32.const	-1
    local.set	1
    block
    local.get	0
    f32.load offset=244
    i32.trunc_sat_f32_s
    local.tee	2
    i32.const	2
    i32.gt_u
    br_if   	0
    local.get	0
    f32.load offset=292
    local.set	3
    local.get	0
    f32.load offset=20
    local.set	4
    local.get	0
    f32.load offset=16
    local.set	5
    local.get	0
    call $gf3044_steer_update
    local.get	5
    f32.const	0x0p0
    f32.gt
    local.set	6
    local.get	5
    local.get	5
    f32.mul
    local.get	4
    local.get	4
    f32.mul
    f32.add
    f32.sqrt
    local.set	5
    i32.const	1
    local.set	1
    block
    local.get	0
    f32.load offset=224
    local.tee	7
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=240
    f32.const	0x0p0
    f32.ne
    local.set	1
    end
    f32.const	0x1p0
    f32.const	-0x1p0
    local.get	6
    select
    local.set	8
    local.get	0
    i32.const	0
    i32.store offset=240
    block
    block
    block
    block
    block
    block
    local.get	5
    f32.const	0x1.4p2
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    f32.load offset=20
    local.tee	9
    local.get	5
    f32.div
    local.set	10
    block
    local.get	0
    f32.load offset=248
    local.tee	11
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	10
    local.get	0
    f32.load offset=264
    f32.abs
    local.tee	4
    local.get	4
    f32.add
    local.tee	4
    f32.const	0x1.fae148p-1
    local.get	4
    f32.const	0x1.fae148p-1
    f32.le
    select
    f32.const	0x1.cccccep-1
    f32.mul
    f32.const	0x1.23d70ap0
    f32.add
    f32.div
    local.set	10
    end
    i32.const	0
    local.set	6
    block
    local.get	2
    i32.eqz
    br_if   	0
    local.get	0
    f32.load offset=348
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	0
    local.get	2
    i32.const	2
    i32.shl
    i32.add
    i32.const	104
    i32.add
    f32.load offset=0
    local.get	10
    f32.abs
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    f32.load offset=352
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	0
    f32.load offset=356
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1056964608
    i32.store offset=352
    local.get	0
    i32.const	0
    i32.store offset=260
    local.get	0
    i32.const	0
    i32.store offset=244
    i32.const	1
    local.set	6
    local.get	0
    local.get	0
    i32.load offset=328
    i32.const	1
    i32.add
    i32.store offset=328
    end
    local.get	0
    f32.load offset=232
    local.set	4
    f32.const	0x0p0
    local.set	12
    block
    local.get	7
    f32.const	0x0p0
    f32.ne
    br_if   	0
    f32.const	0x0p0
    local.set	12
    local.get	4
    f32.const	0x0p0
    f32.ne
    br_if   	0
    block
    local.get	0
    f32.load offset=16
    f32.abs
    f32.const	0x1.333334p0
    f32.mul
    local.get	9
    f32.abs
    f32.lt
    br_if   	0
    f32.const	0x0p0
    local.set	12
    br      	1
    end
    f32.const	0x0p0
    local.set	12
    local.get	5
    f32.const	0x1.ep3
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=240
    f32.const	0x1p0
    local.set	12
    end
    block
    local.get	4
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	0
    i32.const	0
    i32.store offset=316
    f32.const	0x0p0
    local.set	8
    f32.const	0x0p0
    local.get	0
    f32.load offset=36
    f32.sub
    local.get	0
    f32.load offset=40
    f32.mul
    local.get	0
    f32.load offset=48
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    local.tee	10
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    f32.mul
    f32.mul
    local.tee	4
    f32.const	0x1.147ae2p0
    f32.mul
    local.set	5
    block
    local.get	0
    f32.load offset=236
    local.tee	9
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	9
    local.get	3
    f32.sub
    local.tee	10
    f32.store offset=236
    f32.const	0x0p0
    local.set	8
    block
    local.get	10
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	0
    i64.const	0
    i64.store offset=232
    block
    local.get	0
    f32.load offset=252
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=252
    end
    local.get	0
    local.get	0
    i32.load offset=328
    i32.const	1
    i32.add
    i32.store offset=328
    end
    block
    local.get	11
    f32.const	0x0p0
    f32.ne
    br_if   	0
    f32.const	0x0p0
    local.set	10
    local.get	4
    local.set	5
    f32.const	0x0p0
    local.set	4
    br      	5
    end
    local.get	0
    f32.load offset=264
    local.tee	4
    f32.abs
    local.get	0
    i32.load offset=272
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	3
    local.get	0
    local.get	0
    f32.load offset=268
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	4
    f32.add
    f32.store offset=264
    br      	3
    end
    local.get	0
    local.get	10
    f32.store offset=268
    local.get	0
    local.get	0
    f32.load offset=52
    local.tee	10
    f32.store offset=236
    local.get	0
    local.get	10
    local.get	10
    f32.add
    f32.store offset=228
    local.get	5
    local.get	4
    local.get	11
    f32.const	0x0p0
    f32.ne
    select
    local.set	5
    br      	2
    end
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    local.get	5
    f32.div
    local.set	9
    block
    block
    local.get	7
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=228
    f32.const	0x0p0
    f32.gt
    br_if   	0
    local.get	12
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=32
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	1
    end
    local.get	0
    i32.const	0
    i32.store offset=316
    local.get	0
    local.get	0
    f32.load offset=284
    i32.trunc_sat_f32_s
    f32.convert_i32_s
    f32.store offset=288
    block
    block
    local.get	0
    f32.load offset=244
    i32.trunc_sat_f32_s
    local.tee	13
    i32.const	1
    i32.ne
    br_if   	0
    f32.const	0x0p0
    local.set	14
    block
    block
    local.get	7
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	0
    f32.const	0x1p0
    local.get	0
    f32.load offset=336
    local.tee	4
    f32.sub
    f32.const	0x1.47ae14p-8
    f32.mul
    local.get	4
    f32.add
    local.tee	14
    f32.store offset=336
    local.get	0
    local.get	0
    f32.load offset=360
    f32.const	0x1p0
    local.get	14
    f32.sub
    local.tee	4
    f32.mul
    f32.store offset=360
    local.get	0
    local.get	4
    local.get	0
    f32.load offset=364
    f32.mul
    f32.store offset=364
    local.get	0
    local.get	4
    local.get	0
    f32.load offset=368
    f32.mul
    f32.store offset=368
    local.get	0
    f32.const	0x1p0
    local.get	0
    f32.load offset=332
    local.tee	4
    f32.sub
    f32.const	0x1.0c6f7ap-20
    f32.mul
    f32.const	0x1p0
    local.get	5
    local.get	0
    f32.load offset=120
    f32.div
    local.tee	5
    local.get	5
    f32.mul
    local.tee	5
    local.get	5
    f32.const	0x1p0
    f32.gt
    select
    f32.mul
    local.get	4
    f32.add
    local.tee	5
    f32.store offset=332
    local.get	0
    f32.load offset=204
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    f32.mul
    local.set	4
    i32.const	144
    local.set	13
    i32.const	132
    local.set	15
    br      	1
    end
    local.get	0
    i32.const	0
    i32.store offset=336
    local.get	0
    f32.const	0x1p0
    local.get	0
    f32.load offset=332
    local.tee	5
    f32.sub
    f32.const	0x1.0624dep-10
    f32.mul
    local.get	5
    f32.add
    local.tee	5
    f32.store offset=332
    local.get	0
    f32.load offset=276
    local.get	0
    f32.load offset=216
    f32.mul
    local.set	4
    i32.const	180
    local.set	13
    i32.const	168
    local.set	15
    end
    local.get	0
    local.get	15
    i32.add
    f32.load offset=0
    local.get	0
    f32.load offset=40
    f32.add
    local.set	16
    local.get	0
    local.get	13
    i32.add
    f32.load offset=0
    local.set	17
    block
    local.get	5
    f32.const	0x1p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=332
    f32.const	0x1p0
    local.set	5
    end
    local.get	0
    local.get	0
    f32.load offset=32
    local.get	3
    f32.sub
    local.tee	18
    f32.const	0x0p0
    local.get	18
    f32.const	0x0p0
    f32.ge
    select
    f32.store offset=32
    local.get	4
    local.get	8
    f32.mul
    local.get	10
    f32.sub
    local.get	9
    f32.sub
    local.get	16
    local.get	0
    f32.load offset=36
    local.tee	8
    f32.mul
    f32.mul
    local.get	0
    f32.load offset=56
    local.get	5
    f32.mul
    local.tee	5
    f32.mul
    local.set	4
    local.get	9
    f32.const	0x0p0
    local.get	10
    f32.sub
    f32.add
    local.get	8
    local.get	17
    local.get	0
    f32.load offset=44
    f32.add
    local.get	14
    f32.sub
    f32.mul
    f32.mul
    local.get	5
    f32.mul
    local.set	5
    br      	1
    end
    block
    local.get	7
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	9
    f32.const	0x0p0
    local.get	10
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	4
    local.get	0
    f32.load offset=44
    local.get	0
    local.get	13
    i32.const	2
    i32.shl
    i32.add
    local.tee	13
    i32.const	140
    i32.add
    f32.load offset=0
    f32.add
    f32.mul
    f32.mul
    local.get	0
    f32.load offset=56
    local.get	13
    i32.const	152
    i32.add
    f32.load offset=0
    f32.mul
    local.tee	14
    f32.mul
    local.set	5
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    local.get	8
    f32.mul
    local.get	10
    f32.sub
    local.get	9
    f32.sub
    local.get	0
    f32.load offset=40
    local.get	13
    i32.const	128
    i32.add
    f32.load offset=0
    f32.add
    local.get	4
    f32.mul
    f32.mul
    local.get	14
    f32.mul
    local.set	4
    br      	1
    end
    local.get	0
    f32.load offset=56
    local.tee	4
    local.get	9
    f32.const	0x0p0
    local.get	10
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	14
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    f32.mul
    local.set	5
    local.get	4
    local.get	14
    local.get	0
    f32.load offset=40
    f32.mul
    local.get	0
    f32.load offset=276
    local.get	8
    f32.mul
    local.get	10
    f32.sub
    local.get	9
    f32.sub
    f32.mul
    f32.mul
    local.set	4
    end
    f32.const	0x0p0
    local.set	8
    f32.const	0x0p0
    local.get	5
    local.get	4
    f32.add
    f32.sub
    local.get	0
    f32.load offset=60
    f32.mul
    local.tee	10
    f32.const	0x1p-1
    f32.mul
    local.get	10
    local.get	0
    f32.load offset=28
    f32.const	0x1.4p3
    f32.le
    select
    local.set	10
    block
    local.get	11
    f32.const	0x0p0
    f32.eq
    br_if   	0
    block
    local.get	0
    f32.load offset=264
    local.tee	11
    f32.abs
    local.get	0
    i32.load offset=272
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	0
    f32.load offset=268
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	11
    f32.add
    f32.store offset=264
    end
    local.get	0
    local.get	10
    f32.const	-0x1.666666p-2
    f32.mul
    local.tee	10
    f32.abs
    f32.store offset=320
    end
    local.get	0
    local.get	0
    f32.load offset=228
    local.get	3
    f32.sub
    local.tee	3
    f32.const	0x0p0
    local.get	3
    f32.const	0x0p0
    f32.ge
    select
    f32.store offset=228
    br      	3
    end
    local.get	0
    i32.const	0
    i32.store offset=320
    local.get	0
    f32.load offset=244
    i32.trunc_sat_f32_s
    local.set	13
    block
    block
    block
    local.get	0
    f32.load offset=264
    local.tee	4
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	4
    f32.const	0x0p0
    f32.lt
    i32.eqz
    br_if   	2
    local.get	4
    f32.const	0x1.0624dep-9
    f32.add
    local.tee	4
    f32.const	0x0p0
    local.get	4
    f32.const	0x0p0
    f32.le
    select
    local.set	4
    br      	1
    end
    local.get	4
    f32.const	-0x1.0624dep-9
    f32.add
    local.tee	4
    f32.const	0x0p0
    local.get	4
    f32.const	0x0p0
    f32.ge
    select
    local.set	4
    end
    local.get	0
    local.get	4
    f32.store offset=264
    end
    block
    block
    local.get	13
    br_if   	0
    local.get	9
    f32.const	0x0p0
    local.get	10
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	4
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    local.set	5
    local.get	4
    local.get	0
    f32.load offset=40
    f32.mul
    local.get	0
    f32.load offset=276
    local.get	8
    f32.mul
    local.get	10
    f32.sub
    local.get	9
    f32.sub
    f32.mul
    local.set	4
    br      	1
    end
    f32.const	0x1p0
    local.get	0
    f32.load offset=340
    local.get	5
    local.get	0
    local.get	13
    i32.const	2
    i32.shl
    i32.add
    i32.const	80
    i32.add
    f32.load offset=0
    f32.div
    local.tee	5
    f32.mul
    local.get	5
    f32.mul
    local.get	0
    f32.load offset=344
    f32.add
    local.tee	5
    local.get	5
    f32.const	0x1p0
    f32.gt
    select
    local.set	5
    block
    block
    local.get	13
    i32.const	2
    i32.ne
    br_if   	0
    local.get	5
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    f32.mul
    local.set	4
    br      	1
    end
    local.get	5
    f32.const	0x1p0
    f32.add
    local.get	0
    f32.load offset=276
    f32.mul
    local.set	4
    end
    local.get	9
    f32.const	0x0p0
    local.get	10
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	3
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    local.get	0
    f32.load offset=56
    local.get	0
    local.get	13
    i32.const	2
    i32.shl
    i32.add
    i32.const	92
    i32.add
    f32.load offset=0
    f32.mul
    local.tee	14
    f32.mul
    local.set	5
    local.get	4
    local.get	8
    f32.mul
    local.get	10
    f32.sub
    local.get	9
    f32.sub
    local.get	3
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    local.get	14
    f32.mul
    local.set	4
    end
    f32.const	0x0p0
    local.set	10
    block
    block
    local.get	11
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	5
    local.get	4
    f32.add
    local.set	8
    local.get	0
    f32.load offset=284
    i32.trunc_sat_f32_s
    local.get	0
    f32.load offset=288
    i32.trunc_sat_f32_s
    i32.sub
    i32.const	701
    i32.lt_u
    br_if   	1
    f32.const	0x0p0
    local.get	8
    f32.sub
    local.get	0
    f32.load offset=64
    f32.mul
    f32.const	-0x1p2
    f32.mul
    local.set	10
    br      	1
    end
    f32.const	0x0p0
    local.get	5
    local.get	4
    f32.add
    local.tee	8
    f32.sub
    local.get	0
    f32.load offset=64
    f32.mul
    local.set	10
    end
    local.get	0
    f32.const	0x0p0
    local.get	8
    f32.abs
    f32.sub
    local.get	0
    f32.load offset=68
    f32.mul
    local.tee	8
    f32.store offset=316
    br      	2
    end
    local.get	0
    i32.const	0
    i32.store offset=320
    block
    block
    block
    local.get	0
    f32.load offset=264
    local.tee	4
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	4
    f32.const	0x0p0
    f32.lt
    i32.eqz
    br_if   	2
    local.get	4
    f32.const	0x1.0624dep-8
    f32.add
    local.tee	4
    f32.const	0x0p0
    local.get	4
    f32.const	0x0p0
    f32.le
    select
    local.set	4
    br      	1
    end
    local.get	4
    f32.const	-0x1.0624dep-8
    f32.add
    local.tee	4
    f32.const	0x0p0
    local.get	4
    f32.const	0x0p0
    f32.ge
    select
    local.set	4
    end
    local.get	0
    local.get	4
    f32.store offset=264
    end
    local.get	0
    i64.const	0
    i64.store offset=232
    local.get	0
    i64.const	0
    i64.store offset=224
    local.get	0
    i64.const	0
    i64.store offset=252
    local.get	0
    f32.load offset=20
    f32.const	0x1.4p2
    f32.div
    local.set	4
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    f32.const	0x1.4p2
    f32.div
    local.set	12
    f32.const	0x0p0
    local.set	10
    f32.const	0x0p0
    local.set	7
    block
    local.get	5
    f32.const	0x1p-1
    f32.ge
    i32.eqz
    br_if   	0
    local.get	8
    local.get	0
    f32.load offset=276
    f32.mul
    local.set	7
    end
    i32.const	0
    local.set	6
    local.get	0
    i32.const	0
    i32.store offset=316
    local.get	12
    f32.const	0x0p0
    local.get	4
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	8
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    local.set	5
    local.get	7
    local.get	4
    f32.sub
    local.get	12
    f32.sub
    local.get	8
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    local.set	4
    f32.const	0x0p0
    local.set	8
    f32.const	0x0p0
    local.set	12
    local.get	0
    f32.load offset=256
    f32.const	0x0p0
    f32.ne
    local.get	1
    i32.and
    i32.const	1
    i32.ne
    br_if   	4
    br      	2
    end
    f32.const	0x0p0
    local.set	10
    f32.const	0x0p0
    local.set	4
    end
    local.get	0
    f32.load offset=256
    f32.const	0x0p0
    f32.ne
    local.get	1
    i32.and
    i32.const	1
    i32.ne
    br_if   	1
    local.get	12
    f32.const	0x0p0
    f32.ne
    br_if   	1
    local.get	8
    local.set	12
    local.get	7
    f32.const	0x0p0
    f32.ne
    br_if   	2
    end
    local.get	0
    f32.load offset=260
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1056964608
    i32.store offset=260
    local.get	0
    f32.const	0x1p0
    f32.const	0x0p0
    local.get	0
    f32.load offset=16
    f32.const	0x0p0
    f32.gt
    select
    f32.store offset=256
    end
    local.get	8
    local.set	12
    end
    local.get	0
    local.get	10
    f32.store offset=312
    local.get	0
    local.get	5
    f32.store offset=300
    local.get	0
    local.get	4
    f32.store offset=296
    local.get	0
    local.get	5
    local.get	4
    f32.add
    local.tee	7
    f32.store offset=304
    local.get	0
    local.get	4
    f32.const	0x1p-1
    f32.mul
    local.get	5
    f32.const	-0x1p-1
    f32.mul
    f32.add
    f32.store offset=308
    local.get	0
    local.get	7
    local.get	0
    f32.load offset=360
    f32.add
    f32.store offset=360
    local.get	0
    local.get	12
    local.get	0
    f32.load offset=364
    f32.add
    f32.store offset=364
    i32.const	0
    local.set	1
    local.get	6
    i32.eqz
    br_if   	0
    local.get	0
    local.get	2
    f32.convert_i32_u
    f32.store offset=244
    end
    local.get	0
    local.get	1
    i32.store offset=324
    local.get	1
  )
  (export "gf3044StateSize" (func $gf3044_state_size))
  (export "gf3044SteerAttenuate" (func $gf3044_steer_attenuate))
  (export "gf3044SteerUpdate" (func $gf3044_steer_update))
  (export "gf3044A39040Surface0" (func $gf3044_a39040_surface0))
)
