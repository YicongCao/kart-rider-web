	.file	"gf3044_a39040_surface0.c"
	.functype	gf3044_state_size () -> (i32)
	.export_name	gf3044_state_size, gf3044StateSize
	.functype	gf3044_steer_attenuate (f32, f32, f32) -> (f32)
	.export_name	gf3044_steer_attenuate, gf3044SteerAttenuate
	.functype	gf3044_steer_update (i32) -> ()
	.export_name	gf3044_steer_update, gf3044SteerUpdate
	.functype	gf3044_a39040_surface0 (i32) -> (i32)
	.export_name	gf3044_a39040_surface0, gf3044A39040Surface0
	.section	.text.gf3044_state_size,"R",@
	.hidden	gf3044_state_size               # -- Begin function gf3044_state_size
	.globl	gf3044_state_size
	.type	gf3044_state_size,@function
gf3044_state_size:                      # @gf3044_state_size
	.functype	gf3044_state_size () -> (i32)
# %bb.0:
	i32.const	196
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_steer_attenuate,"R",@
	.hidden	gf3044_steer_attenuate          # -- Begin function gf3044_steer_attenuate
	.globl	gf3044_steer_attenuate
	.type	gf3044_steer_attenuate,@function
gf3044_steer_attenuate:                 # @gf3044_steer_attenuate
	.functype	gf3044_steer_attenuate (f32, f32, f32) -> (f32)
	.local  	f32, i32
# %bb.0:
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
	br_if   	0                               # 0: down to label0
# %bb.1:
	f32.const	0x0p0
	local.set	3
	local.get	1
	f32.const	-0x1.9fe368p6
	f32.lt  
	br_if   	0                               # 0: down to label0
# %bb.2:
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
.LBB1_3:
	end_block                               # label0:
	local.get	3
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_steer_update,"R",@
	.hidden	gf3044_steer_update             # -- Begin function gf3044_steer_update
	.globl	gf3044_steer_update
	.type	gf3044_steer_update,@function
gf3044_steer_update:                    # @gf3044_steer_update
	.functype	gf3044_steer_update (i32) -> ()
	.local  	f32, f32, f32, i32
# %bb.0:
	local.get	0
	f32.load	4
	local.get	0
	f32.load	0
	f32.mul 
	local.get	0
	f32.load	8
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
	f32.load	16
	local.get	0
	f32.load	68
	f32.div 
	local.get	0
	f32.load	72
	f32.mul 
	f32.abs 
	f32.sub 
	local.tee	3
	f32.const	0x1.62e42ep6
	f32.gt  
	br_if   	0                               # 0: down to label1
# %bb.1:
	f32.const	0x0p0
	local.set	2
	local.get	3
	f32.const	-0x1.9fe368p6
	f32.lt  
	br_if   	0                               # 0: down to label1
# %bb.2:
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
.LBB2_3:
	end_block                               # label1:
	local.get	1
	local.get	2
	f32.mul 
	local.set	2
	block   	
	local.get	0
	f32.load	12
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label2
# %bb.4:
	local.get	2
	local.get	0
	f32.load	144
	local.tee	1
	f32.mul 
	f32.const	0x0p0
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label2
# %bb.5:
	local.get	1
	f32.abs 
	local.get	2
	f32.abs 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label2
# %bb.6:
	local.get	1
	local.set	2
.LBB2_7:
	end_block                               # label2:
	local.get	0
	local.get	2
	f32.store	140
	local.get	0
	local.get	2
	f32.store	144
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_a39040_surface0,"R",@
	.hidden	gf3044_a39040_surface0          # -- Begin function gf3044_a39040_surface0
	.globl	gf3044_a39040_surface0
	.type	gf3044_a39040_surface0,@function
gf3044_a39040_surface0:                 # @gf3044_a39040_surface0
	.functype	gf3044_a39040_surface0 (i32) -> (i32)
	.local  	f32, f32, f32, f32, f32, f32, f32, f32, i32, f32, i32, f32, f32, f32, f32, f32, i32
# %bb.0:
	local.get	0
	f32.load	4
	local.get	0
	f32.load	0
	local.tee	1
	f32.mul 
	local.get	0
	f32.load	8
	f32.const	0x1.921fbp1
	f32.mul 
	f32.const	0x1.68p7
	f32.div 
	f32.mul 
	local.set	2
	local.get	0
	f32.load	20
	local.tee	3
	local.get	3
	f32.mul 
	local.set	4
	local.get	0
	f32.load	16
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
	f32.load	68
	f32.div 
	local.get	0
	f32.load	72
	f32.mul 
	f32.abs 
	f32.sub 
	local.tee	8
	f32.const	0x1.62e42ep6
	f32.gt  
	br_if   	0                               # 0: down to label3
# %bb.1:
	f32.const	0x0p0
	local.set	7
	local.get	8
	f32.const	-0x1.9fe368p6
	f32.lt  
	br_if   	0                               # 0: down to label3
# %bb.2:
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
.LBB3_3:
	end_block                               # label3:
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
	f32.load	12
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label4
# %bb.4:
	local.get	7
	local.get	0
	f32.load	144
	local.tee	6
	f32.mul 
	f32.const	0x0p0
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label4
# %bb.5:
	local.get	6
	f32.abs 
	local.get	7
	f32.abs 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label4
# %bb.6:
	local.get	6
	local.set	7
.LBB3_7:
	end_block                               # label4:
	local.get	5
	f32.const	0x0p0
	f32.gt  
	local.set	9
	local.get	4
	f32.sqrt
	local.set	4
	local.get	0
	f32.load	156
	local.set	10
	local.get	0
	local.get	7
	f32.store	140
	local.get	0
	local.get	7
	f32.store	144
	i32.const	1
	local.set	11
	block   	
	local.get	0
	f32.load	88
	local.tee	6
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label5
# %bb.8:
	local.get	0
	f32.load	104
	f32.const	0x0p0
	f32.ne  
	local.set	11
.LBB3_9:
	end_block                               # label5:
	f32.const	0x1p0
	f32.const	-0x1p0
	local.get	9
	f32.select
	local.set	12
	local.get	0
	i32.const	0
	i32.store	104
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
	br_if   	0                               # 0: down to label15
# %bb.10:
	local.get	3
	local.get	4
	f32.div 
	local.set	13
	f32.const	0x0p0
	local.set	14
	block   	
	local.get	0
	f32.load	112
	local.tee	15
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label16
# %bb.11:
	local.get	13
	f32.const	0x1.fae148p-1
	local.get	0
	f32.load	128
	f32.abs 
	local.tee	8
	local.get	8
	f32.add 
	local.tee	8
	local.get	8
	f32.const	0x1.fae148p-1
	f32.le  
	f32.select
	f32.const	0x1.ccccccp-1
	f32.mul 
	f32.const	0x1.23d70ap0
	f32.add 
	f32.div 
	local.set	13
.LBB3_12:
	end_block                               # label16:
	local.get	0
	f32.load	96
	local.set	8
	block   	
	local.get	6
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label17
# %bb.13:
	local.get	8
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label17
# %bb.14:
	block   	
	local.get	5
	f32.abs 
	f32.const	0x1.333334p0
	f32.mul 
	local.get	3
	f32.abs 
	f32.lt  
	br_if   	0                               # 0: down to label18
# %bb.15:
	f32.const	0x0p0
	local.set	14
	br      	1                               # 1: down to label17
.LBB3_16:
	end_block                               # label18:
	f32.const	0x0p0
	local.set	14
	local.get	4
	f32.const	0x1.ep3
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label17
# %bb.17:
	local.get	0
	i32.const	1065353216
	i32.store	104
	f32.const	0x1p0
	local.set	14
.LBB3_18:
	end_block                               # label17:
	block   	
	local.get	8
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label19
# %bb.19:
	local.get	2
	local.get	0
	f32.load	44
	f32.mul 
	f32.const	0x0p0
	local.get	0
	f32.load	32
	f32.sub 
	local.get	0
	f32.load	36
	f32.mul 
	f32.mul 
	local.tee	7
	f32.const	0x1.147ae2p0
	f32.mul 
	local.set	3
	block   	
	local.get	0
	f32.load	100
	local.tee	4
	f32.const	0x0p0
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label20
# %bb.20:
	local.get	0
	local.get	4
	local.get	10
	f32.sub 
	local.tee	4
	f32.store	100
	f32.const	0x0p0
	local.set	2
	block   	
	local.get	4
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label21
# %bb.21:
	local.get	0
	i64.const	0
	i64.store	96:p2align=2
	block   	
	local.get	0
	f32.load	116
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label22
# %bb.22:
	local.get	0
	i32.const	1065353216
	i32.store	116
.LBB3_23:
	end_block                               # label22:
	local.get	0
	local.get	0
	i32.load	192
	i32.const	1
	i32.add 
	i32.store	192
	f32.const	0x0p0
	local.set	8
.LBB3_24:
	end_block                               # label21:
	i32.const	0
	local.set	9
	block   	
	local.get	15
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label23
# %bb.25:
	local.get	7
	local.set	3
	f32.const	0x0p0
	local.set	7
	br      	6                               # 6: down to label12
.LBB3_26:
	end_block                               # label23:
	block   	
	local.get	0
	f32.load	128
	local.tee	7
	f32.abs 
	local.get	0
	i32.load	136
	f32.convert_i32_u
	f32.const	0x1.c28f5cp-4
	f32.mul 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label24
# %bb.27:
	local.get	0
	local.get	0
	f32.load	132
	f32.const	0x1.0624dep-9
	f32.mul 
	local.get	7
	f32.add 
	f32.store	128
.LBB3_28:
	end_block                               # label24:
	f32.const	0x0p0
	local.set	7
	br      	5                               # 5: down to label12
.LBB3_29:
	end_block                               # label20:
	local.get	0
	local.get	1
	f32.store	132
	local.get	0
	local.get	0
	f32.load	48
	local.tee	4
	f32.store	100
	local.get	0
	local.get	4
	local.get	4
	f32.add 
	f32.store	92
	f32.const	0x0p0
	local.set	2
	local.get	3
	local.get	7
	local.get	15
	f32.const	0x0p0
	f32.ne  
	f32.select
	local.set	3
	i32.const	0
	local.set	9
	f32.const	0x0p0
	local.set	7
	br      	4                               # 4: down to label12
.LBB3_30:
	end_block                               # label19:
	local.get	0
	f32.load	24
	f32.const	0x1p-1
	f32.mul 
	local.get	4
	f32.div 
	local.set	4
	local.get	6
	f32.const	0x0p0
	f32.ne  
	br_if   	1                               # 1: down to label14
# %bb.31:
	block   	
	block   	
	local.get	0
	f32.load	92
	f32.const	0x0p0
	f32.gt  
	br_if   	0                               # 0: down to label26
# %bb.32:
	local.get	14
	f32.const	0x0p0
	f32.eq  
	br_if   	1                               # 1: down to label25
.LBB3_33:
	end_block                               # label26:
	local.get	0
	local.get	0
	f32.load	148
	f32.store	152
	local.get	0
	f32.load	52
	local.tee	2
	local.get	4
	f32.const	0x0p0
	local.get	13
	f32.sub 
	f32.add 
	local.get	0
	f32.load	32
	local.tee	1
	local.get	0
	f32.load	40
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
	f32.load	36
	f32.mul 
	f32.mul 
	f32.mul 
	local.set	7
	br      	3                               # 3: down to label13
.LBB3_34:
	end_block                               # label25:
	local.get	0
	i32.const	0
	i32.store	184
	block   	
	block   	
	block   	
	local.get	0
	f32.load	128
	local.tee	3
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label29
# %bb.35:
	local.get	3
	f32.const	0x0p0
	f32.lt  
	i32.eqz
	br_if   	2                               # 2: down to label27
# %bb.36:
	f32.const	0x0p0
	local.get	3
	f32.const	0x1.0624dep-9
	f32.add 
	local.tee	3
	local.get	3
	f32.const	0x0p0
	f32.le  
	f32.select
	local.set	3
	br      	1                               # 1: down to label28
.LBB3_37:
	end_block                               # label29:
	local.get	3
	f32.const	-0x1.0624dep-9
	f32.add 
	local.tee	3
	f32.const	0x0p0
	local.get	3
	f32.const	0x0p0
	f32.ge  
	f32.select
	local.set	3
.LBB3_38:
	end_block                               # label28:
	local.get	0
	local.get	3
	f32.store	128
.LBB3_39:
	end_block                               # label27:
	local.get	0
	f32.load	60
	f32.const	0x0p0
	local.get	7
	local.get	12
	f32.mul 
	local.get	13
	f32.sub 
	local.get	4
	f32.sub 
	local.get	0
	f32.load	32
	local.tee	3
	local.get	0
	f32.load	36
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
	f32.load	40
	f32.mul 
	f32.mul 
	local.tee	3
	f32.add 
	f32.sub 
	f32.mul 
	local.set	2
	local.get	0
	f32.load	108
	f32.const	0x0p0
	f32.ne  
	local.set	9
	br      	4                               # 4: down to label11
.LBB3_40:
	end_block                               # label15:
	local.get	0
	i32.const	0
	i32.store	184
	block   	
	block   	
	block   	
	local.get	0
	f32.load	128
	local.tee	2
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label32
# %bb.41:
	local.get	2
	f32.const	0x0p0
	f32.lt  
	i32.eqz
	br_if   	2                               # 2: down to label30
# %bb.42:
	f32.const	0x0p0
	local.get	2
	f32.const	0x1.0624dep-8
	f32.add 
	local.tee	2
	local.get	2
	f32.const	0x0p0
	f32.le  
	f32.select
	local.set	2
	br      	1                               # 1: down to label31
.LBB3_43:
	end_block                               # label32:
	local.get	2
	f32.const	-0x1.0624dep-8
	f32.add 
	local.tee	2
	f32.const	0x0p0
	local.get	2
	f32.const	0x0p0
	f32.ge  
	f32.select
	local.set	2
.LBB3_44:
	end_block                               # label31:
	local.get	0
	local.get	2
	f32.store	128
.LBB3_45:
	end_block                               # label30:
	local.get	0
	i64.const	0
	i64.store	96:p2align=2
	local.get	0
	i64.const	0
	i64.store	88:p2align=2
	local.get	0
	i64.const	0
	i64.store	116:p2align=2
	i32.const	0
	local.set	9
	local.get	0
	i32.const	0
	i32.store	180
	f32.const	0x0p0
	local.set	2
	f32.const	0x0p0
	local.get	3
	f32.const	0x1.4p2
	f32.div 
	local.tee	6
	f32.sub 
	local.get	0
	f32.load	24
	f32.const	0x1p-1
	f32.mul 
	f32.const	0x1.4p2
	f32.div 
	local.tee	8
	f32.add 
	local.get	0
	f32.load	32
	local.tee	13
	local.get	0
	f32.load	40
	f32.mul 
	f32.mul 
	local.set	3
	local.get	13
	local.get	0
	f32.load	36
	f32.mul 
	local.get	12
	local.get	7
	f32.mul 
	f32.const	0x0p0
	local.get	4
	f32.const	0x1p-1
	f32.ge  
	f32.select
	local.get	6
	f32.sub 
	local.get	8
	f32.sub 
	f32.mul 
	local.set	7
	i32.const	0
	i32.eqz
	br_if   	8                               # 8: down to label6
	br      	7                               # 7: down to label7
.LBB3_46:
	end_block                               # label14:
	local.get	0
	local.get	0
	f32.load	148
	f32.store	152
	local.get	0
	f32.load	84
	local.tee	7
	local.get	0
	f32.load	52
	local.tee	1
	local.get	4
	f32.const	0x0p0
	local.get	13
	f32.sub 
	f32.add 
	local.get	0
	f32.load	32
	local.tee	16
	local.get	0
	f32.load	40
	local.get	0
	f32.load	80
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
	f32.load	36
	local.get	0
	f32.load	76
	f32.add 
	local.get	16
	f32.mul 
	f32.mul 
	f32.mul 
	f32.mul 
	local.set	7
.LBB3_47:
	end_block                               # label13:
	f32.const	0x0p0
	local.get	3
	local.get	7
	f32.add 
	f32.sub 
	local.get	0
	f32.load	56
	f32.mul 
	local.tee	4
	f32.const	0x1p-1
	f32.mul 
	local.get	4
	local.get	0
	f32.load	28
	f32.const	0x1.4p3
	f32.le  
	f32.select
	local.set	2
	local.get	0
	f32.load	108
	local.set	4
	block   	
	local.get	15
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label33
# %bb.48:
	block   	
	local.get	0
	f32.load	128
	local.tee	12
	f32.abs 
	local.get	0
	i32.load	136
	f32.convert_i32_u
	f32.const	0x1.c28f5cp-4
	f32.mul 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label34
# %bb.49:
	local.get	0
	local.get	0
	f32.load	132
	f32.const	0x1.0624dep-9
	f32.mul 
	local.get	12
	f32.add 
	f32.store	128
.LBB3_50:
	end_block                               # label34:
	local.get	0
	local.get	2
	f32.const	-0x1.666666p-2
	f32.mul 
	f32.abs 
	f32.store	184
.LBB3_51:
	end_block                               # label33:
	local.get	4
	f32.const	0x0p0
	f32.ne  
	local.set	9
	local.get	0
	local.get	0
	f32.load	92
	local.get	10
	f32.sub 
	local.tee	4
	f32.const	0x0p0
	local.get	4
	f32.const	0x0p0
	f32.ge  
	f32.select
	f32.store	92
.LBB3_52:
	end_block                               # label12:
	local.get	8
	f32.const	0x0p0
	f32.ne  
	br_if   	1                               # 1: down to label10
# %bb.53:
	local.get	6
	f32.const	0x0p0
	f32.ne  
	br_if   	1                               # 1: down to label10
# %bb.54:
	local.get	0
	f32.load	92
	f32.const	0x0p0
	f32.gt  
	br_if   	1                               # 1: down to label10
.LBB3_55:
	end_block                               # label11:
	local.get	14
	f32.const	0x0p0
	f32.eq  
	br_if   	1                               # 1: down to label9
.LBB3_56:
	end_block                               # label10:
	local.get	0
	i32.const	0
	i32.store	180
	local.get	14
	f32.const	0x0p0
	f32.eq  
	local.set	17
	br      	1                               # 1: down to label8
.LBB3_57:
	end_block                               # label9:
	local.get	0
	f32.const	0x0p0
	local.get	3
	local.get	7
	f32.add 
	f32.abs 
	f32.sub 
	local.get	0
	f32.load	64
	f32.mul 
	f32.store	180
	i32.const	1
	local.set	17
.LBB3_58:
	end_block                               # label8:
	local.get	0
	f32.load	120
	f32.const	0x0p0
	f32.ne  
	local.get	11
	i32.and 
	i32.const	1
	i32.ne  
	br_if   	1                               # 1: down to label6
# %bb.59:
	local.get	6
	f32.const	0x0p0
	f32.ne  
	br_if   	1                               # 1: down to label6
# %bb.60:
	local.get	17
	i32.eqz
	br_if   	1                               # 1: down to label6
.LBB3_61:
	end_block                               # label7:
	local.get	0
	f32.load	124
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label6
# %bb.62:
	local.get	0
	i32.const	1056964608
	i32.store	124
	local.get	0
	f32.const	0x1p0
	f32.const	0x0p0
	local.get	5
	f32.const	0x0p0
	f32.gt  
	f32.select
	f32.store	120
.LBB3_63:
	end_block                               # label6:
	local.get	0
	local.get	2
	f32.store	176
	local.get	0
	local.get	3
	f32.store	164
	local.get	0
	local.get	7
	f32.store	160
	local.get	0
	i32.const	-1
	i32.const	0
	local.get	9
	i32.select
	local.tee	9
	i32.store	188
	local.get	0
	local.get	3
	local.get	7
	f32.add 
	f32.store	168
	local.get	0
	local.get	7
	f32.const	0x1p-1
	f32.mul 
	local.get	3
	f32.const	-0x1p-1
	f32.mul 
	f32.add 
	f32.store	172
	local.get	9
                                        # fallthrough-return
	end_function
                                        # -- End function
	.type	gf3044_scratch,@object          # @gf3044_scratch
	.section	.bss.gf3044_scratch,"R",@
	.p2align	4, 0x0
gf3044_scratch:
	.skip	4096
	.size	gf3044_scratch, 4096

	.no_dead_strip	gf3044_a39040_surface0
	.no_dead_strip	gf3044_scratch
	.no_dead_strip	gf3044_state_size
	.no_dead_strip	gf3044_steer_attenuate
	.no_dead_strip	gf3044_steer_update
	.ident	"Apple clang version 21.0.0 (clang-2100.4.1.1)"
	.no_dead_strip	__indirect_function_table
	.section	.custom_section.producers,"",@
	.int8	1
	.int8	12
	.ascii	"processed-by"
	.int8	1
	.int8	11
	.ascii	"Apple clang"
	.int8	25
	.ascii	"21.0.0 (clang-2100.4.1.1)"
	.section	.bss.gf3044_scratch,"R",@
	.section	.custom_section.target_features,"",@
	.int8	8
	.int8	43
	.int8	11
	.ascii	"bulk-memory"
	.int8	43
	.int8	15
	.ascii	"bulk-memory-opt"
	.int8	43
	.int8	22
	.ascii	"call-indirect-overlong"
	.int8	43
	.int8	10
	.ascii	"multivalue"
	.int8	43
	.int8	15
	.ascii	"mutable-globals"
	.int8	43
	.int8	19
	.ascii	"nontrapping-fptoint"
	.int8	43
	.int8	15
	.ascii	"reference-types"
	.int8	43
	.int8	8
	.ascii	"sign-ext"
	.section	.bss.gf3044_scratch,"R",@
