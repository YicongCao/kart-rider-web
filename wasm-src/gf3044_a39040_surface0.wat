(module
  (memory (export "memory") 2)
  (func $gf3044_state_size (result i32)
    i32.const	244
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
    f32.load offset=148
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
    f32.store offset=144
    local.get	0
    local.get	2
    f32.store offset=148
  )
  (func $gf3044_a39040_surface0 (param i32) (result i32)
    (local f32  f32  f32  i32  i32  f32  f32  f32  f32  f32  f32  f32)
    local.get	0
    f32.load offset=160
    local.set	1
    local.get	0
    f32.load offset=20
    local.set	2
    local.get	0
    f32.load offset=16
    local.set	3
    local.get	0
    call $gf3044_steer_update
    local.get	3
    f32.const	0x0p0
    f32.gt
    local.set	4
    local.get	3
    local.get	3
    f32.mul
    local.get	2
    local.get	2
    f32.mul
    f32.add
    f32.sqrt
    local.set	3
    i32.const	1
    local.set	5
    block
    local.get	0
    f32.load offset=92
    local.tee	6
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=108
    f32.const	0x0p0
    f32.ne
    local.set	5
    end
    f32.const	0x1p0
    f32.const	-0x1p0
    local.get	4
    select
    local.set	7
    local.get	0
    i32.const	0
    i32.store offset=108
    block
    block
    block
    local.get	3
    f32.const	0x1.4p2
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    f32.load offset=20
    local.tee	8
    local.get	3
    f32.div
    local.set	2
    f32.const	0x0p0
    local.set	9
    block
    local.get	0
    f32.load offset=116
    local.tee	10
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	2
    local.get	0
    f32.load offset=132
    f32.abs
    local.tee	11
    local.get	11
    f32.add
    local.tee	11
    f32.const	0x1.fae148p-1
    local.get	11
    f32.const	0x1.fae148p-1
    f32.le
    select
    f32.const	0x1.cccccep-1
    f32.mul
    f32.const	0x1.23d70ap0
    f32.add
    f32.div
    local.set	2
    end
    local.get	0
    f32.load offset=100
    local.set	11
    block
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	11
    f32.const	0x0p0
    f32.ne
    br_if   	0
    block
    local.get	0
    f32.load offset=16
    f32.abs
    f32.const	0x1.333334p0
    f32.mul
    local.get	8
    f32.abs
    f32.lt
    br_if   	0
    f32.const	0x0p0
    local.set	9
    br      	1
    end
    f32.const	0x0p0
    local.set	9
    local.get	3
    f32.const	0x1.ep3
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=108
    f32.const	0x1p0
    local.set	9
    end
    block
    block
    local.get	11
    f32.const	0x0p0
    f32.eq
    br_if   	0
    i32.const	0
    local.set	4
    local.get	0
    i32.const	0
    i32.store offset=184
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
    local.tee	11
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
    local.tee	2
    f32.const	0x1.147ae2p0
    f32.mul
    local.set	3
    block
    local.get	0
    f32.load offset=104
    local.tee	7
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	7
    local.get	1
    f32.sub
    local.tee	7
    f32.store offset=104
    f32.const	0x0p0
    local.set	11
    block
    local.get	7
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	0
    i64.const	0
    i64.store offset=100
    block
    local.get	0
    f32.load offset=120
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=120
    end
    local.get	0
    local.get	0
    i32.load offset=196
    i32.const	1
    i32.add
    i32.store offset=196
    end
    block
    local.get	10
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	2
    local.set	3
    f32.const	0x0p0
    local.set	2
    br      	3
    end
    block
    local.get	0
    f32.load offset=132
    local.tee	2
    f32.abs
    local.get	0
    i32.load offset=140
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	0
    f32.load offset=136
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	2
    f32.add
    f32.store offset=132
    end
    f32.const	0x0p0
    local.set	2
    br      	2
    end
    local.get	0
    local.get	11
    f32.store offset=136
    local.get	0
    local.get	0
    f32.load offset=52
    local.tee	11
    f32.store offset=104
    local.get	0
    local.get	11
    local.get	11
    f32.add
    f32.store offset=96
    f32.const	0x0p0
    local.set	11
    local.get	3
    local.get	2
    local.get	10
    f32.const	0x0p0
    f32.ne
    select
    local.set	3
    f32.const	0x0p0
    local.set	2
    br      	1
    end
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    local.get	3
    f32.div
    local.set	11
    block
    block
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=96
    f32.const	0x0p0
    f32.gt
    br_if   	0
    local.get	9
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
    i32.store offset=184
    local.get	0
    local.get	0
    f32.load offset=152
    i32.trunc_sat_f32_s
    f32.convert_i32_s
    f32.store offset=156
    block
    block
    local.get	6
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	11
    f32.const	0x0p0
    local.get	2
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	8
    local.get	0
    f32.load offset=44
    local.get	0
    f32.load offset=84
    f32.add
    f32.mul
    f32.mul
    local.get	0
    f32.load offset=56
    local.get	0
    f32.load offset=88
    f32.mul
    local.tee	12
    f32.mul
    local.set	3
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
    local.get	7
    f32.mul
    local.get	2
    f32.sub
    local.get	11
    f32.sub
    local.get	0
    f32.load offset=40
    local.get	0
    f32.load offset=80
    f32.add
    local.get	8
    f32.mul
    f32.mul
    local.get	12
    f32.mul
    local.set	2
    br      	1
    end
    local.get	0
    f32.load offset=56
    local.tee	8
    local.get	11
    f32.const	0x0p0
    local.get	2
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	12
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    f32.mul
    local.set	3
    local.get	8
    local.get	12
    local.get	0
    f32.load offset=40
    f32.mul
    local.get	0
    f32.load offset=144
    local.get	7
    f32.mul
    local.get	2
    f32.sub
    local.get	11
    f32.sub
    f32.mul
    f32.mul
    local.set	2
    end
    local.get	0
    f32.load offset=112
    local.set	7
    f32.const	0x0p0
    local.get	3
    local.get	2
    f32.add
    f32.sub
    local.get	0
    f32.load offset=60
    f32.mul
    local.tee	11
    f32.const	0x1p-1
    f32.mul
    local.get	11
    local.get	0
    f32.load offset=28
    f32.const	0x1.4p3
    f32.le
    select
    local.set	11
    block
    local.get	10
    f32.const	0x0p0
    f32.eq
    br_if   	0
    block
    local.get	0
    f32.load offset=132
    local.tee	10
    f32.abs
    local.get	0
    i32.load offset=140
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	0
    f32.load offset=136
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	10
    f32.add
    f32.store offset=132
    end
    local.get	0
    local.get	11
    f32.const	-0x1.666666p-2
    f32.mul
    local.tee	11
    f32.abs
    f32.store offset=188
    end
    local.get	7
    f32.const	0x0p0
    f32.ne
    local.set	4
    local.get	0
    local.get	0
    f32.load offset=96
    local.get	1
    f32.sub
    local.tee	7
    f32.const	0x0p0
    local.get	7
    f32.const	0x0p0
    f32.ge
    select
    f32.store offset=96
    br      	1
    end
    local.get	0
    i32.const	0
    i32.store offset=188
    block
    block
    block
    local.get	0
    f32.load offset=132
    local.tee	3
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	3
    f32.const	0x0p0
    f32.lt
    i32.eqz
    br_if   	2
    local.get	3
    f32.const	0x1.0624dep-9
    f32.add
    local.tee	3
    f32.const	0x0p0
    local.get	3
    f32.const	0x0p0
    f32.le
    select
    local.set	3
    br      	1
    end
    local.get	3
    f32.const	-0x1.0624dep-9
    f32.add
    local.tee	3
    f32.const	0x0p0
    local.get	3
    f32.const	0x0p0
    f32.ge
    select
    local.set	3
    end
    local.get	0
    local.get	3
    f32.store offset=132
    end
    local.get	11
    f32.const	0x0p0
    local.get	2
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	1
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    local.set	3
    local.get	1
    local.get	0
    f32.load offset=40
    f32.mul
    local.get	0
    f32.load offset=144
    local.get	7
    f32.mul
    local.get	2
    f32.sub
    local.get	11
    f32.sub
    f32.mul
    local.set	2
    local.get	0
    f32.load offset=112
    local.set	1
    block
    block
    local.get	10
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	2
    local.get	3
    f32.add
    local.set	7
    block
    local.get	0
    f32.load offset=152
    i32.trunc_sat_f32_s
    local.get	0
    f32.load offset=156
    i32.trunc_sat_f32_s
    i32.sub
    i32.const	701
    i32.ge_u
    br_if   	0
    f32.const	0x0p0
    local.set	11
    br      	2
    end
    f32.const	0x0p0
    local.get	7
    f32.sub
    local.get	0
    f32.load offset=64
    f32.mul
    f32.const	-0x1p2
    f32.mul
    local.set	11
    br      	1
    end
    f32.const	0x0p0
    local.get	2
    local.get	3
    f32.add
    local.tee	7
    f32.sub
    local.get	0
    f32.load offset=64
    f32.mul
    local.set	11
    end
    local.get	1
    f32.const	0x0p0
    f32.ne
    local.set	4
    local.get	0
    f32.const	0x0p0
    local.get	7
    f32.abs
    f32.sub
    local.get	0
    f32.load offset=68
    f32.mul
    f32.store offset=184
    end
    local.get	0
    f32.load offset=124
    f32.const	0x0p0
    f32.ne
    local.get	5
    i32.and
    i32.const	1
    i32.ne
    br_if   	2
    local.get	9
    f32.const	0x0p0
    f32.ne
    br_if   	2
    local.get	6
    f32.const	0x0p0
    f32.eq
    br_if   	1
    br      	2
    end
    local.get	0
    i32.const	0
    i32.store offset=188
    block
    block
    block
    local.get	0
    f32.load offset=132
    local.tee	2
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	2
    f32.const	0x0p0
    f32.lt
    i32.eqz
    br_if   	2
    local.get	2
    f32.const	0x1.0624dep-8
    f32.add
    local.tee	2
    f32.const	0x0p0
    local.get	2
    f32.const	0x0p0
    f32.le
    select
    local.set	2
    br      	1
    end
    local.get	2
    f32.const	-0x1.0624dep-8
    f32.add
    local.tee	2
    f32.const	0x0p0
    local.get	2
    f32.const	0x0p0
    f32.ge
    select
    local.set	2
    end
    local.get	0
    local.get	2
    f32.store offset=132
    end
    local.get	0
    i64.const	0
    i64.store offset=100
    local.get	0
    i64.const	0
    i64.store offset=92
    local.get	0
    i64.const	0
    i64.store offset=120
    local.get	0
    f32.load offset=20
    f32.const	0x1.4p2
    f32.div
    local.set	2
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    f32.const	0x1.4p2
    f32.div
    local.set	6
    f32.const	0x0p0
    local.set	11
    f32.const	0x0p0
    local.set	9
    block
    local.get	3
    f32.const	0x1p-1
    f32.ge
    i32.eqz
    br_if   	0
    local.get	7
    local.get	0
    f32.load offset=144
    f32.mul
    local.set	9
    end
    i32.const	0
    local.set	4
    local.get	0
    i32.const	0
    i32.store offset=184
    local.get	6
    f32.const	0x0p0
    local.get	2
    f32.sub
    f32.add
    local.get	0
    f32.load offset=36
    local.tee	7
    local.get	0
    f32.load offset=44
    f32.mul
    f32.mul
    local.set	3
    local.get	9
    local.get	2
    f32.sub
    local.get	6
    f32.sub
    local.get	7
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    local.set	2
    local.get	0
    f32.load offset=124
    f32.const	0x0p0
    f32.ne
    local.get	5
    i32.and
    i32.const	1
    i32.ne
    br_if   	1
    end
    local.get	0
    f32.load offset=128
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1056964608
    i32.store offset=128
    local.get	0
    f32.const	0x1p0
    f32.const	0x0p0
    local.get	0
    f32.load offset=16
    f32.const	0x0p0
    f32.gt
    select
    f32.store offset=124
    end
    local.get	0
    local.get	11
    f32.store offset=180
    local.get	0
    local.get	3
    f32.store offset=168
    local.get	0
    local.get	2
    f32.store offset=164
    local.get	0
    i32.const	0
    local.get	4
    i32.sub
    local.tee	5
    i32.store offset=192
    local.get	0
    local.get	3
    local.get	2
    f32.add
    f32.store offset=172
    local.get	0
    local.get	2
    f32.const	0x1p-1
    f32.mul
    local.get	3
    f32.const	-0x1p-1
    f32.mul
    f32.add
    f32.store offset=176
    local.get	5
  )
  (export "gf3044StateSize" (func $gf3044_state_size))
  (export "gf3044SteerAttenuate" (func $gf3044_steer_attenuate))
  (export "gf3044SteerUpdate" (func $gf3044_steer_update))
  (export "gf3044A39040Surface0" (func $gf3044_a39040_surface0))
)
