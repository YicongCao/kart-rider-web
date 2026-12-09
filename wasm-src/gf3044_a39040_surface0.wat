(module
  (memory (export "memory") 2)
  (func $gf3044_state_size (result i32)
    i32.const	196
  )
  (func $gf3044_steer_attenuate (param f32  f32  f32) (result f32)
    (local f32  i32)
    f32.const	0x1.fffffep127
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
    local.tee	1
    f32.const	0x1.62e42ep6
    f32.gt
    br_if   	0
    f32.const	0x0p0
    local.set	3
    local.get	1
    f32.const	-0x1.9fe368p6
    f32.lt
    br_if   	0
    local.get	1
    f32.const	0x1.715476p0
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.tee	3
    i32.trunc_sat_f32_s
    local.get	3
    local.get	3
    f32.trunc
    f32.lt
    i32.sub
    local.tee	4
    i32.const	23
    i32.shl
    local.get	1
    local.get	4
    f32.convert_i32_s
    local.tee	3
    f32.const	-0x1.63p-1
    f32.mul
    f32.add
    local.get	3
    f32.const	0x1.bd0106p-13
    f32.mul
    f32.add
    local.tee	3
    f32.const	0x1.27e4fcp-22
    f32.mul
    f32.const	0x1.71de3ap-19
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.a01a02p-16
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.a01a02p-13
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.6c16c2p-10
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.11111p-7
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.555556p-5
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1.555556p-3
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1p0
    f32.add
    local.get	3
    f32.mul
    f32.const	0x1p0
    f32.add
    i32.reinterpret_f32
    i32.add
    f32.reinterpret_i32
    local.set	3
    end
    local.get	3
  )
  (func $gf3044_steer_update (param i32)
    (local f32  f32  f32  i32)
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
    f32.const	0x1.fffffep127
    local.set	2
    block
    f32.const	0x0p0
    local.get	0
    f32.load offset=16
    local.get	0
    f32.load offset=68
    f32.div
    local.get	0
    f32.load offset=72
    f32.mul
    f32.abs
    f32.sub
    local.tee	3
    f32.const	0x1.62e42ep6
    f32.gt
    br_if   	0
    f32.const	0x0p0
    local.set	2
    local.get	3
    f32.const	-0x1.9fe368p6
    f32.lt
    br_if   	0
    local.get	3
    f32.const	0x1.715476p0
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.tee	2
    i32.trunc_sat_f32_s
    local.get	2
    local.get	2
    f32.trunc
    f32.lt
    i32.sub
    local.tee	4
    i32.const	23
    i32.shl
    local.get	3
    local.get	4
    f32.convert_i32_s
    local.tee	2
    f32.const	-0x1.63p-1
    f32.mul
    f32.add
    local.get	2
    f32.const	0x1.bd0106p-13
    f32.mul
    f32.add
    local.tee	2
    f32.const	0x1.27e4fcp-22
    f32.mul
    f32.const	0x1.71de3ap-19
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.a01a02p-16
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.a01a02p-13
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.6c16c2p-10
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.11111p-7
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.555556p-5
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1.555556p-3
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1p0
    f32.add
    local.get	2
    f32.mul
    f32.const	0x1p0
    f32.add
    i32.reinterpret_f32
    i32.add
    f32.reinterpret_i32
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
    f32.load offset=144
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
    f32.store offset=140
    local.get	0
    local.get	2
    f32.store offset=144
  )
  (func $gf3044_a39040_surface0 (param i32) (result i32)
    (local f32  f32  f32  f32  f32  f32  f32  f32  i32  f32  i32  f32  f32  f32  f32  f32  i32)
    local.get	0
    f32.load offset=4
    local.get	0
    f32.load offset=0
    local.tee	1
    f32.mul
    local.get	0
    f32.load offset=8
    f32.const	0x1.921fbp1
    f32.mul
    f32.const	0x1.68p7
    f32.div
    f32.mul
    local.set	2
    local.get	0
    f32.load offset=20
    local.tee	3
    local.get	3
    f32.mul
    local.set	4
    local.get	0
    f32.load offset=16
    local.tee	5
    local.get	5
    f32.mul
    local.set	6
    f32.const	0x1.fffffep127
    local.set	7
    block
    f32.const	0x0p0
    local.get	5
    local.get	0
    f32.load offset=68
    f32.div
    local.get	0
    f32.load offset=72
    f32.mul
    f32.abs
    f32.sub
    local.tee	8
    f32.const	0x1.62e42ep6
    f32.gt
    br_if   	0
    f32.const	0x0p0
    local.set	7
    local.get	8
    f32.const	-0x1.9fe368p6
    f32.lt
    br_if   	0
    local.get	8
    f32.const	0x1.715476p0
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.tee	7
    i32.trunc_sat_f32_s
    local.get	7
    local.get	7
    f32.trunc
    f32.lt
    i32.sub
    local.tee	9
    i32.const	23
    i32.shl
    local.get	8
    local.get	9
    f32.convert_i32_s
    local.tee	7
    f32.const	-0x1.63p-1
    f32.mul
    f32.add
    local.get	7
    f32.const	0x1.bd0106p-13
    f32.mul
    f32.add
    local.tee	7
    f32.const	0x1.27e4fcp-22
    f32.mul
    f32.const	0x1.71de3ap-19
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.a01a02p-16
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.a01a02p-13
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.6c16c2p-10
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.11111p-7
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.555556p-5
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1.555556p-3
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1p-1
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1p0
    f32.add
    local.get	7
    f32.mul
    f32.const	0x1p0
    f32.add
    i32.reinterpret_f32
    i32.add
    f32.reinterpret_i32
    local.set	7
    end
    local.get	6
    local.get	4
    f32.add
    local.set	4
    local.get	2
    local.get	7
    f32.mul
    local.set	7
    block
    local.get	0
    f32.load offset=12
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	7
    local.get	0
    f32.load offset=144
    local.tee	6
    f32.mul
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	6
    f32.abs
    local.get	7
    f32.abs
    f32.lt
    i32.eqz
    br_if   	0
    local.get	6
    local.set	7
    end
    local.get	5
    f32.const	0x0p0
    f32.gt
    local.set	9
    local.get	4
    f32.sqrt
    local.set	4
    local.get	0
    f32.load offset=156
    local.set	10
    local.get	0
    local.get	7
    f32.store offset=140
    local.get	0
    local.get	7
    f32.store offset=144
    i32.const	1
    local.set	11
    block
    local.get	0
    f32.load offset=88
    local.tee	6
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    f32.load offset=104
    f32.const	0x0p0
    f32.ne
    local.set	11
    end
    f32.const	0x1p0
    f32.const	-0x1p0
    local.get	9
    select
    local.set	12
    local.get	0
    i32.const	0
    i32.store offset=104
    block
    block
    block
    block
    block
    block
    block
    block
    block
    block
    local.get	4
    f32.const	0x1.4p2
    f32.gt
    i32.eqz
    br_if   	0
    local.get	3
    local.get	4
    f32.div
    local.set	13
    f32.const	0x0p0
    local.set	14
    block
    local.get	0
    f32.load offset=112
    local.tee	15
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	13
    f32.const	0x1.fae148p-1
    local.get	0
    f32.load offset=128
    f32.abs
    local.tee	8
    local.get	8
    f32.add
    local.tee	8
    local.get	8
    f32.const	0x1.fae148p-1
    f32.le
    select
    f32.const	0x1.ccccccp-1
    f32.mul
    f32.const	0x1.23d70ap0
    f32.add
    f32.div
    local.set	13
    end
    local.get	0
    f32.load offset=96
    local.set	8
    block
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	8
    f32.const	0x0p0
    f32.ne
    br_if   	0
    block
    local.get	5
    f32.abs
    f32.const	0x1.333334p0
    f32.mul
    local.get	3
    f32.abs
    f32.lt
    br_if   	0
    f32.const	0x0p0
    local.set	14
    br      	1
    end
    f32.const	0x0p0
    local.set	14
    local.get	4
    f32.const	0x1.ep3
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=104
    f32.const	0x1p0
    local.set	14
    end
    block
    local.get	8
    f32.const	0x0p0
    f32.eq
    br_if   	0
    local.get	2
    local.get	0
    f32.load offset=44
    f32.mul
    f32.const	0x0p0
    local.get	0
    f32.load offset=32
    f32.sub
    local.get	0
    f32.load offset=36
    f32.mul
    f32.mul
    local.tee	7
    f32.const	0x1.147ae2p0
    f32.mul
    local.set	3
    block
    local.get	0
    f32.load offset=100
    local.tee	4
    f32.const	0x0p0
    f32.gt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	4
    local.get	10
    f32.sub
    local.tee	4
    f32.store offset=100
    f32.const	0x0p0
    local.set	2
    block
    local.get	4
    f32.const	0x0p0
    f32.le
    i32.eqz
    br_if   	0
    local.get	0
    i64.const	0
    i64.store offset=96
    block
    local.get	0
    f32.load offset=116
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1065353216
    i32.store offset=116
    end
    local.get	0
    local.get	0
    i32.load offset=192
    i32.const	1
    i32.add
    i32.store offset=192
    f32.const	0x0p0
    local.set	8
    end
    i32.const	0
    local.set	9
    block
    local.get	15
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	7
    local.set	3
    f32.const	0x0p0
    local.set	7
    br      	6
    end
    block
    local.get	0
    f32.load offset=128
    local.tee	7
    f32.abs
    local.get	0
    i32.load offset=136
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	0
    f32.load offset=132
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	7
    f32.add
    f32.store offset=128
    end
    f32.const	0x0p0
    local.set	7
    br      	5
    end
    local.get	0
    local.get	1
    f32.store offset=132
    local.get	0
    local.get	0
    f32.load offset=48
    local.tee	4
    f32.store offset=100
    local.get	0
    local.get	4
    local.get	4
    f32.add
    f32.store offset=92
    f32.const	0x0p0
    local.set	2
    local.get	3
    local.get	7
    local.get	15
    f32.const	0x0p0
    f32.ne
    select
    local.set	3
    i32.const	0
    local.set	9
    f32.const	0x0p0
    local.set	7
    br      	4
    end
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    local.get	4
    f32.div
    local.set	4
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	1
    block
    block
    local.get	0
    f32.load offset=92
    f32.const	0x0p0
    f32.gt
    br_if   	0
    local.get	14
    f32.const	0x0p0
    f32.eq
    br_if   	1
    end
    local.get	0
    local.get	0
    f32.load offset=148
    f32.store offset=152
    local.get	0
    f32.load offset=52
    local.tee	2
    local.get	4
    f32.const	0x0p0
    local.get	13
    f32.sub
    f32.add
    local.get	0
    f32.load offset=32
    local.tee	1
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    f32.mul
    local.set	3
    local.get	2
    local.get	7
    local.get	12
    f32.mul
    local.get	13
    f32.sub
    local.get	4
    f32.sub
    local.get	1
    local.get	0
    f32.load offset=36
    f32.mul
    f32.mul
    f32.mul
    local.set	7
    br      	3
    end
    local.get	0
    i32.const	0
    i32.store offset=184
    block
    block
    block
    local.get	0
    f32.load offset=128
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
    f32.const	0x0p0
    local.get	3
    f32.const	0x1.0624dep-9
    f32.add
    local.tee	3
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
    f32.store offset=128
    end
    local.get	0
    f32.load offset=60
    f32.const	0x0p0
    local.get	7
    local.get	12
    f32.mul
    local.get	13
    f32.sub
    local.get	4
    f32.sub
    local.get	0
    f32.load offset=32
    local.tee	3
    local.get	0
    f32.load offset=36
    f32.mul
    f32.mul
    local.tee	7
    local.get	4
    f32.const	0x0p0
    local.get	13
    f32.sub
    f32.add
    local.get	3
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    local.tee	3
    f32.add
    f32.sub
    f32.mul
    local.set	2
    local.get	0
    f32.load offset=108
    f32.const	0x0p0
    f32.ne
    local.set	9
    br      	4
    end
    local.get	0
    i32.const	0
    i32.store offset=184
    block
    block
    block
    local.get	0
    f32.load offset=128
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
    f32.const	0x0p0
    local.get	2
    f32.const	0x1.0624dep-8
    f32.add
    local.tee	2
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
    f32.store offset=128
    end
    local.get	0
    i64.const	0
    i64.store offset=96
    local.get	0
    i64.const	0
    i64.store offset=88
    local.get	0
    i64.const	0
    i64.store offset=116
    i32.const	0
    local.set	9
    local.get	0
    i32.const	0
    i32.store offset=180
    f32.const	0x0p0
    local.set	2
    f32.const	0x0p0
    local.get	3
    f32.const	0x1.4p2
    f32.div
    local.tee	6
    f32.sub
    local.get	0
    f32.load offset=24
    f32.const	0x1p-1
    f32.mul
    f32.const	0x1.4p2
    f32.div
    local.tee	8
    f32.add
    local.get	0
    f32.load offset=32
    local.tee	13
    local.get	0
    f32.load offset=40
    f32.mul
    f32.mul
    local.set	3
    local.get	13
    local.get	0
    f32.load offset=36
    f32.mul
    local.get	12
    local.get	7
    f32.mul
    f32.const	0x0p0
    local.get	4
    f32.const	0x1p-1
    f32.ge
    select
    local.get	6
    f32.sub
    local.get	8
    f32.sub
    f32.mul
    local.set	7
    i32.const	0
    i32.eqz
    br_if   	8
    br      	7
    end
    local.get	0
    local.get	0
    f32.load offset=148
    f32.store offset=152
    local.get	0
    f32.load offset=84
    local.tee	7
    local.get	0
    f32.load offset=52
    local.tee	1
    local.get	4
    f32.const	0x0p0
    local.get	13
    f32.sub
    f32.add
    local.get	0
    f32.load offset=32
    local.tee	16
    local.get	0
    f32.load offset=40
    local.get	0
    f32.load offset=80
    f32.add
    f32.mul
    f32.mul
    f32.mul
    f32.mul
    local.set	3
    local.get	7
    local.get	1
    local.get	2
    local.get	12
    f32.mul
    local.get	13
    f32.sub
    local.get	4
    f32.sub
    local.get	0
    f32.load offset=36
    local.get	0
    f32.load offset=76
    f32.add
    local.get	16
    f32.mul
    f32.mul
    f32.mul
    f32.mul
    local.set	7
    end
    f32.const	0x0p0
    local.get	3
    local.get	7
    f32.add
    f32.sub
    local.get	0
    f32.load offset=56
    f32.mul
    local.tee	4
    f32.const	0x1p-1
    f32.mul
    local.get	4
    local.get	0
    f32.load offset=28
    f32.const	0x1.4p3
    f32.le
    select
    local.set	2
    local.get	0
    f32.load offset=108
    local.set	4
    block
    local.get	15
    f32.const	0x0p0
    f32.eq
    br_if   	0
    block
    local.get	0
    f32.load offset=128
    local.tee	12
    f32.abs
    local.get	0
    i32.load offset=136
    f32.convert_i32_u
    f32.const	0x1.c28f5cp-4
    f32.mul
    f32.lt
    i32.eqz
    br_if   	0
    local.get	0
    local.get	0
    f32.load offset=132
    f32.const	0x1.0624dep-9
    f32.mul
    local.get	12
    f32.add
    f32.store offset=128
    end
    local.get	0
    local.get	2
    f32.const	-0x1.666666p-2
    f32.mul
    f32.abs
    f32.store offset=184
    end
    local.get	4
    f32.const	0x0p0
    f32.ne
    local.set	9
    local.get	0
    local.get	0
    f32.load offset=92
    local.get	10
    f32.sub
    local.tee	4
    f32.const	0x0p0
    local.get	4
    f32.const	0x0p0
    f32.ge
    select
    f32.store offset=92
    end
    local.get	8
    f32.const	0x0p0
    f32.ne
    br_if   	1
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	1
    local.get	0
    f32.load offset=92
    f32.const	0x0p0
    f32.gt
    br_if   	1
    end
    local.get	14
    f32.const	0x0p0
    f32.eq
    br_if   	1
    end
    local.get	0
    i32.const	0
    i32.store offset=180
    local.get	14
    f32.const	0x0p0
    f32.eq
    local.set	17
    br      	1
    end
    local.get	0
    f32.const	0x0p0
    local.get	3
    local.get	7
    f32.add
    f32.abs
    f32.sub
    local.get	0
    f32.load offset=64
    f32.mul
    f32.store offset=180
    i32.const	1
    local.set	17
    end
    local.get	0
    f32.load offset=120
    f32.const	0x0p0
    f32.ne
    local.get	11
    i32.and
    i32.const	1
    i32.ne
    br_if   	1
    local.get	6
    f32.const	0x0p0
    f32.ne
    br_if   	1
    local.get	17
    i32.eqz
    br_if   	1
    end
    local.get	0
    f32.load offset=124
    f32.const	0x0p0
    f32.ne
    br_if   	0
    local.get	0
    i32.const	1056964608
    i32.store offset=124
    local.get	0
    f32.const	0x1p0
    f32.const	0x0p0
    local.get	5
    f32.const	0x0p0
    f32.gt
    select
    f32.store offset=120
    end
    local.get	0
    local.get	2
    f32.store offset=176
    local.get	0
    local.get	3
    f32.store offset=164
    local.get	0
    local.get	7
    f32.store offset=160
    local.get	0
    i32.const	-1
    i32.const	0
    local.get	9
    select
    local.tee	9
    i32.store offset=188
    local.get	0
    local.get	3
    local.get	7
    f32.add
    f32.store offset=168
    local.get	0
    local.get	7
    f32.const	0x1p-1
    f32.mul
    local.get	3
    f32.const	-0x1p-1
    f32.mul
    f32.add
    f32.store offset=172
    local.get	9
  )
  (export "gf3044StateSize" (func $gf3044_state_size))
  (export "gf3044SteerAttenuate" (func $gf3044_steer_attenuate))
  (export "gf3044SteerUpdate" (func $gf3044_steer_update))
  (export "gf3044A39040Surface0" (func $gf3044_a39040_surface0))
)
