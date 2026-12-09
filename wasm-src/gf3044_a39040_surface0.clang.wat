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
	i32.const	372
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_steer_attenuate,"R",@
	.hidden	gf3044_steer_attenuate          # -- Begin function gf3044_steer_attenuate
	.globl	gf3044_steer_attenuate
	.type	gf3044_steer_attenuate,@function
gf3044_steer_attenuate:                 # @gf3044_steer_attenuate
	.functype	gf3044_steer_attenuate (f32, f32, f32) -> (f32)
	.local  	f32, f64, f64
# %bb.0:
	f32.const	infinity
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
	br_if   	0                               # 0: down to label0
# %bb.1:
	f32.const	0x0p0
	local.set	3
	local.get	4
	f64.const	-0x1.74910d52d3052p9
	f64.lt  
	br_if   	0                               # 0: down to label0
# %bb.2:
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
	.local  	f32, f32, f64, f64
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
	f32.const	infinity
	local.set	2
	block   	
	f32.const	0x0p0
	local.get	0
	f32.load	16
	local.get	0
	f32.load	72
	f32.div 
	local.get	0
	f32.load	76
	f32.mul 
	f32.abs 
	f32.sub 
	f64.promote_f32
	local.tee	3
	f64.const	0x1.62e42fefa39efp9
	f64.gt  
	br_if   	0                               # 0: down to label1
# %bb.1:
	f32.const	0x0p0
	local.set	2
	local.get	3
	f64.const	-0x1.74910d52d3052p9
	f64.lt  
	br_if   	0                               # 0: down to label1
# %bb.2:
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
	f32.load	280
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
	f32.store	276
	local.get	0
	local.get	2
	f32.store	280
                                        # fallthrough-return
	end_function
                                        # -- End function
	.section	.text.gf3044_a39040_surface0,"R",@
	.hidden	gf3044_a39040_surface0          # -- Begin function gf3044_a39040_surface0
	.globl	gf3044_a39040_surface0
	.type	gf3044_a39040_surface0,@function
gf3044_a39040_surface0:                 # @gf3044_a39040_surface0
	.functype	gf3044_a39040_surface0 (i32) -> (i32)
	.local  	i32, i32, f32, f32, f32, i32, f32, f32, f32, f32, f32, f32, i32, f32, i32, f32, f32, f32
# %bb.0:
	i32.const	-1
	local.set	1
	block   	
	local.get	0
	f32.load	244
	i32.trunc_sat_f32_s
	local.tee	2
	i32.const	2
	i32.gt_u
	br_if   	0                               # 0: down to label3
# %bb.1:
	local.get	0
	f32.load	292
	local.set	3
	local.get	0
	f32.load	20
	local.set	4
	local.get	0
	f32.load	16
	local.set	5
	local.get	0
	call	gf3044_steer_update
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
	f32.load	224
	local.tee	7
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label4
# %bb.2:
	local.get	0
	f32.load	240
	f32.const	0x0p0
	f32.ne  
	local.set	1
.LBB3_3:
	end_block                               # label4:
	f32.const	0x1p0
	f32.const	-0x1p0
	local.get	6
	f32.select
	local.set	8
	local.get	0
	i32.const	0
	i32.store	240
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
	br_if   	0                               # 0: down to label10
# %bb.4:
	local.get	0
	f32.load	20
	local.tee	9
	local.get	5
	f32.div 
	local.set	10
	block   	
	local.get	0
	f32.load	248
	local.tee	11
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label11
# %bb.5:
	local.get	10
	local.get	0
	f32.load	264
	f32.abs 
	local.tee	4
	local.get	4
	f32.add 
	local.tee	4
	f32.const	0x1.fae148p-1
	local.get	4
	f32.const	0x1.fae148p-1
	f32.le  
	f32.select
	f32.const	0x1.cccccep-1
	f32.mul 
	f32.const	0x1.23d70ap0
	f32.add 
	f32.div 
	local.set	10
.LBB3_6:
	end_block                               # label11:
	i32.const	0
	local.set	6
	block   	
	local.get	2
	i32.eqz
	br_if   	0                               # 0: down to label12
# %bb.7:
	local.get	0
	f32.load	348
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label12
# %bb.8:
	local.get	0
	local.get	2
	i32.const	2
	i32.shl 
	i32.add 
	i32.const	104
	i32.add 
	f32.load	0
	local.get	10
	f32.abs 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label12
# %bb.9:
	local.get	0
	f32.load	352
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label12
# %bb.10:
	local.get	0
	f32.load	356
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label12
# %bb.11:
	local.get	0
	i32.const	1056964608
	i32.store	352
	local.get	0
	i32.const	0
	i32.store	260
	local.get	0
	i32.const	0
	i32.store	244
	i32.const	1
	local.set	6
	local.get	0
	local.get	0
	i32.load	328
	i32.const	1
	i32.add 
	i32.store	328
.LBB3_12:
	end_block                               # label12:
	local.get	0
	f32.load	232
	local.set	4
	f32.const	0x0p0
	local.set	12
	block   	
	local.get	7
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label13
# %bb.13:
	f32.const	0x0p0
	local.set	12
	local.get	4
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label13
# %bb.14:
	block   	
	local.get	0
	f32.load	16
	f32.abs 
	f32.const	0x1.333334p0
	f32.mul 
	local.get	9
	f32.abs 
	f32.lt  
	br_if   	0                               # 0: down to label14
# %bb.15:
	f32.const	0x0p0
	local.set	12
	br      	1                               # 1: down to label13
.LBB3_16:
	end_block                               # label14:
	f32.const	0x0p0
	local.set	12
	local.get	5
	f32.const	0x1.ep3
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label13
# %bb.17:
	local.get	0
	i32.const	1065353216
	i32.store	240
	f32.const	0x1p0
	local.set	12
.LBB3_18:
	end_block                               # label13:
	block   	
	local.get	4
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label15
# %bb.19:
	local.get	0
	i32.const	0
	i32.store	316
	f32.const	0x0p0
	local.set	8
	f32.const	0x0p0
	local.get	0
	f32.load	36
	f32.sub 
	local.get	0
	f32.load	40
	f32.mul 
	local.get	0
	f32.load	48
	local.get	0
	f32.load	4
	local.get	0
	f32.load	0
	local.tee	10
	f32.mul 
	local.get	0
	f32.load	8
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
	f32.load	236
	local.tee	9
	f32.const	0x0p0
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label16
# %bb.20:
	local.get	0
	local.get	9
	local.get	3
	f32.sub 
	local.tee	10
	f32.store	236
	f32.const	0x0p0
	local.set	8
	block   	
	local.get	10
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label17
# %bb.21:
	local.get	0
	i64.const	0
	i64.store	232:p2align=2
	block   	
	local.get	0
	f32.load	252
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label18
# %bb.22:
	local.get	0
	i32.const	1065353216
	i32.store	252
.LBB3_23:
	end_block                               # label18:
	local.get	0
	local.get	0
	i32.load	328
	i32.const	1
	i32.add 
	i32.store	328
.LBB3_24:
	end_block                               # label17:
	block   	
	local.get	11
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label19
# %bb.25:
	f32.const	0x0p0
	local.set	10
	local.get	4
	local.set	5
	f32.const	0x0p0
	local.set	4
	br      	5                               # 5: down to label8
.LBB3_26:
	end_block                               # label19:
	local.get	0
	f32.load	264
	local.tee	4
	f32.abs 
	local.get	0
	i32.load	272
	f32.convert_i32_u
	f32.const	0x1.c28f5cp-4
	f32.mul 
	f32.lt  
	i32.eqz
	br_if   	3                               # 3: down to label9
# %bb.27:
	local.get	0
	local.get	0
	f32.load	268
	f32.const	0x1.0624dep-9
	f32.mul 
	local.get	4
	f32.add 
	f32.store	264
	br      	3                               # 3: down to label9
.LBB3_28:
	end_block                               # label16:
	local.get	0
	local.get	10
	f32.store	268
	local.get	0
	local.get	0
	f32.load	52
	local.tee	10
	f32.store	236
	local.get	0
	local.get	10
	local.get	10
	f32.add 
	f32.store	228
	local.get	5
	local.get	4
	local.get	11
	f32.const	0x0p0
	f32.ne  
	f32.select
	local.set	5
	br      	2                               # 2: down to label9
.LBB3_29:
	end_block                               # label15:
	local.get	0
	f32.load	24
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
	br_if   	0                               # 0: down to label21
# %bb.30:
	local.get	0
	f32.load	228
	f32.const	0x0p0
	f32.gt  
	br_if   	0                               # 0: down to label21
# %bb.31:
	local.get	12
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label21
# %bb.32:
	local.get	0
	f32.load	32
	f32.const	0x0p0
	f32.gt  
	i32.eqz
	br_if   	1                               # 1: down to label20
.LBB3_33:
	end_block                               # label21:
	local.get	0
	i32.const	0
	i32.store	316
	local.get	0
	local.get	0
	f32.load	284
	i32.trunc_sat_f32_s
	f32.convert_i32_s
	f32.store	288
	block   	
	block   	
	local.get	0
	f32.load	244
	i32.trunc_sat_f32_s
	local.tee	13
	i32.const	1
	i32.ne  
	br_if   	0                               # 0: down to label23
# %bb.34:
	f32.const	0x0p0
	local.set	14
	block   	
	block   	
	local.get	7
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label25
# %bb.35:
	local.get	0
	f32.const	0x1p0
	local.get	0
	f32.load	336
	local.tee	4
	f32.sub 
	f32.const	0x1.47ae14p-8
	f32.mul 
	local.get	4
	f32.add 
	local.tee	14
	f32.store	336
	local.get	0
	local.get	0
	f32.load	360
	f32.const	0x1p0
	local.get	14
	f32.sub 
	local.tee	4
	f32.mul 
	f32.store	360
	local.get	0
	local.get	4
	local.get	0
	f32.load	364
	f32.mul 
	f32.store	364
	local.get	0
	local.get	4
	local.get	0
	f32.load	368
	f32.mul 
	f32.store	368
	local.get	0
	f32.const	0x1p0
	local.get	0
	f32.load	332
	local.tee	4
	f32.sub 
	f32.const	0x1.0c6f7ap-20
	f32.mul 
	f32.const	0x1p0
	local.get	5
	local.get	0
	f32.load	120
	f32.div 
	local.tee	5
	local.get	5
	f32.mul 
	local.tee	5
	local.get	5
	f32.const	0x1p0
	f32.gt  
	f32.select
	f32.mul 
	local.get	4
	f32.add 
	local.tee	5
	f32.store	332
	local.get	0
	f32.load	204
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
	f32.mul 
	local.set	4
	i32.const	144
	local.set	13
	i32.const	132
	local.set	15
	br      	1                               # 1: down to label24
.LBB3_36:
	end_block                               # label25:
	local.get	0
	i32.const	0
	i32.store	336
	local.get	0
	f32.const	0x1p0
	local.get	0
	f32.load	332
	local.tee	5
	f32.sub 
	f32.const	0x1.0624dep-10
	f32.mul 
	local.get	5
	f32.add 
	local.tee	5
	f32.store	332
	local.get	0
	f32.load	276
	local.get	0
	f32.load	216
	f32.mul 
	local.set	4
	i32.const	180
	local.set	13
	i32.const	168
	local.set	15
.LBB3_37:
	end_block                               # label24:
	local.get	0
	local.get	15
	i32.add 
	f32.load	0
	local.get	0
	f32.load	40
	f32.add 
	local.set	16
	local.get	0
	local.get	13
	i32.add 
	f32.load	0
	local.set	17
	block   	
	local.get	5
	f32.const	0x1p0
	f32.gt  
	i32.eqz
	br_if   	0                               # 0: down to label26
# %bb.38:
	local.get	0
	i32.const	1065353216
	i32.store	332
	f32.const	0x1p0
	local.set	5
.LBB3_39:
	end_block                               # label26:
	local.get	0
	local.get	0
	f32.load	32
	local.get	3
	f32.sub 
	local.tee	18
	f32.const	0x0p0
	local.get	18
	f32.const	0x0p0
	f32.ge  
	f32.select
	f32.store	32
	local.get	4
	local.get	8
	f32.mul 
	local.get	10
	f32.sub 
	local.get	9
	f32.sub 
	local.get	16
	local.get	0
	f32.load	36
	local.tee	8
	f32.mul 
	f32.mul 
	local.get	0
	f32.load	56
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
	f32.load	44
	f32.add 
	local.get	14
	f32.sub 
	f32.mul 
	f32.mul 
	local.get	5
	f32.mul 
	local.set	5
	br      	1                               # 1: down to label22
.LBB3_40:
	end_block                               # label23:
	block   	
	local.get	7
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label27
# %bb.41:
	local.get	9
	f32.const	0x0p0
	local.get	10
	f32.sub 
	f32.add 
	local.get	0
	f32.load	36
	local.tee	4
	local.get	0
	f32.load	44
	local.get	0
	local.get	13
	i32.const	2
	i32.shl 
	i32.add 
	local.tee	13
	i32.const	140
	i32.add 
	f32.load	0
	f32.add 
	f32.mul 
	f32.mul 
	local.get	0
	f32.load	56
	local.get	13
	i32.const	152
	i32.add 
	f32.load	0
	f32.mul 
	local.tee	14
	f32.mul 
	local.set	5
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
	local.get	8
	f32.mul 
	local.get	10
	f32.sub 
	local.get	9
	f32.sub 
	local.get	0
	f32.load	40
	local.get	13
	i32.const	128
	i32.add 
	f32.load	0
	f32.add 
	local.get	4
	f32.mul 
	f32.mul 
	local.get	14
	f32.mul 
	local.set	4
	br      	1                               # 1: down to label22
.LBB3_42:
	end_block                               # label27:
	local.get	0
	f32.load	56
	local.tee	4
	local.get	9
	f32.const	0x0p0
	local.get	10
	f32.sub 
	f32.add 
	local.get	0
	f32.load	36
	local.tee	14
	local.get	0
	f32.load	44
	f32.mul 
	f32.mul 
	f32.mul 
	local.set	5
	local.get	4
	local.get	14
	local.get	0
	f32.load	40
	f32.mul 
	local.get	0
	f32.load	276
	local.get	8
	f32.mul 
	local.get	10
	f32.sub 
	local.get	9
	f32.sub 
	f32.mul 
	f32.mul 
	local.set	4
.LBB3_43:
	end_block                               # label22:
	f32.const	0x0p0
	local.set	8
	f32.const	0x0p0
	local.get	5
	local.get	4
	f32.add 
	f32.sub 
	local.get	0
	f32.load	60
	f32.mul 
	local.tee	10
	f32.const	0x1p-1
	f32.mul 
	local.get	10
	local.get	0
	f32.load	28
	f32.const	0x1.4p3
	f32.le  
	f32.select
	local.set	10
	block   	
	local.get	11
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label28
# %bb.44:
	block   	
	local.get	0
	f32.load	264
	local.tee	11
	f32.abs 
	local.get	0
	i32.load	272
	f32.convert_i32_u
	f32.const	0x1.c28f5cp-4
	f32.mul 
	f32.lt  
	i32.eqz
	br_if   	0                               # 0: down to label29
# %bb.45:
	local.get	0
	local.get	0
	f32.load	268
	f32.const	0x1.0624dep-9
	f32.mul 
	local.get	11
	f32.add 
	f32.store	264
.LBB3_46:
	end_block                               # label29:
	local.get	0
	local.get	10
	f32.const	-0x1.666666p-2
	f32.mul 
	local.tee	10
	f32.abs 
	f32.store	320
.LBB3_47:
	end_block                               # label28:
	local.get	0
	local.get	0
	f32.load	228
	local.get	3
	f32.sub 
	local.tee	3
	f32.const	0x0p0
	local.get	3
	f32.const	0x0p0
	f32.ge  
	f32.select
	f32.store	228
	br      	3                               # 3: down to label8
.LBB3_48:
	end_block                               # label20:
	local.get	0
	i32.const	0
	i32.store	320
	local.get	0
	f32.load	244
	i32.trunc_sat_f32_s
	local.set	13
	block   	
	block   	
	block   	
	local.get	0
	f32.load	264
	local.tee	4
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label32
# %bb.49:
	local.get	4
	f32.const	0x0p0
	f32.lt  
	i32.eqz
	br_if   	2                               # 2: down to label30
# %bb.50:
	local.get	4
	f32.const	0x1.0624dep-9
	f32.add 
	local.tee	4
	f32.const	0x0p0
	local.get	4
	f32.const	0x0p0
	f32.le  
	f32.select
	local.set	4
	br      	1                               # 1: down to label31
.LBB3_51:
	end_block                               # label32:
	local.get	4
	f32.const	-0x1.0624dep-9
	f32.add 
	local.tee	4
	f32.const	0x0p0
	local.get	4
	f32.const	0x0p0
	f32.ge  
	f32.select
	local.set	4
.LBB3_52:
	end_block                               # label31:
	local.get	0
	local.get	4
	f32.store	264
.LBB3_53:
	end_block                               # label30:
	block   	
	block   	
	local.get	13
	br_if   	0                               # 0: down to label34
# %bb.54:
	local.get	9
	f32.const	0x0p0
	local.get	10
	f32.sub 
	f32.add 
	local.get	0
	f32.load	36
	local.tee	4
	local.get	0
	f32.load	44
	f32.mul 
	f32.mul 
	local.set	5
	local.get	4
	local.get	0
	f32.load	40
	f32.mul 
	local.get	0
	f32.load	276
	local.get	8
	f32.mul 
	local.get	10
	f32.sub 
	local.get	9
	f32.sub 
	f32.mul 
	local.set	4
	br      	1                               # 1: down to label33
.LBB3_55:
	end_block                               # label34:
	f32.const	0x1p0
	local.get	0
	f32.load	340
	local.get	5
	local.get	0
	local.get	13
	i32.const	2
	i32.shl 
	i32.add 
	i32.const	80
	i32.add 
	f32.load	0
	f32.div 
	local.tee	5
	f32.mul 
	local.get	5
	f32.mul 
	local.get	0
	f32.load	344
	f32.add 
	local.tee	5
	local.get	5
	f32.const	0x1p0
	f32.gt  
	f32.select
	local.set	5
	block   	
	block   	
	local.get	13
	i32.const	2
	i32.ne  
	br_if   	0                               # 0: down to label36
# %bb.56:
	local.get	5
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
	f32.mul 
	local.set	4
	br      	1                               # 1: down to label35
.LBB3_57:
	end_block                               # label36:
	local.get	5
	f32.const	0x1p0
	f32.add 
	local.get	0
	f32.load	276
	f32.mul 
	local.set	4
.LBB3_58:
	end_block                               # label35:
	local.get	9
	f32.const	0x0p0
	local.get	10
	f32.sub 
	f32.add 
	local.get	0
	f32.load	36
	local.tee	3
	local.get	0
	f32.load	44
	f32.mul 
	f32.mul 
	local.get	0
	f32.load	56
	local.get	0
	local.get	13
	i32.const	2
	i32.shl 
	i32.add 
	i32.const	92
	i32.add 
	f32.load	0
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
	f32.load	40
	f32.mul 
	f32.mul 
	local.get	14
	f32.mul 
	local.set	4
.LBB3_59:
	end_block                               # label33:
	f32.const	0x0p0
	local.set	10
	block   	
	block   	
	local.get	11
	f32.const	0x0p0
	f32.eq  
	br_if   	0                               # 0: down to label38
# %bb.60:
	local.get	5
	local.get	4
	f32.add 
	local.set	8
	local.get	0
	f32.load	284
	i32.trunc_sat_f32_s
	local.get	0
	f32.load	288
	i32.trunc_sat_f32_s
	i32.sub 
	i32.const	701
	i32.lt_u
	br_if   	1                               # 1: down to label37
# %bb.61:
	f32.const	0x0p0
	local.get	8
	f32.sub 
	local.get	0
	f32.load	64
	f32.mul 
	f32.const	-0x1p2
	f32.mul 
	local.set	10
	br      	1                               # 1: down to label37
.LBB3_62:
	end_block                               # label38:
	f32.const	0x0p0
	local.get	5
	local.get	4
	f32.add 
	local.tee	8
	f32.sub 
	local.get	0
	f32.load	64
	f32.mul 
	local.set	10
.LBB3_63:
	end_block                               # label37:
	local.get	0
	f32.const	0x0p0
	local.get	8
	f32.abs 
	f32.sub 
	local.get	0
	f32.load	68
	f32.mul 
	local.tee	8
	f32.store	316
	br      	2                               # 2: down to label8
.LBB3_64:
	end_block                               # label10:
	local.get	0
	i32.const	0
	i32.store	320
	block   	
	block   	
	block   	
	local.get	0
	f32.load	264
	local.tee	4
	f32.const	0x0p0
	f32.le  
	i32.eqz
	br_if   	0                               # 0: down to label41
# %bb.65:
	local.get	4
	f32.const	0x0p0
	f32.lt  
	i32.eqz
	br_if   	2                               # 2: down to label39
# %bb.66:
	local.get	4
	f32.const	0x1.0624dep-8
	f32.add 
	local.tee	4
	f32.const	0x0p0
	local.get	4
	f32.const	0x0p0
	f32.le  
	f32.select
	local.set	4
	br      	1                               # 1: down to label40
.LBB3_67:
	end_block                               # label41:
	local.get	4
	f32.const	-0x1.0624dep-8
	f32.add 
	local.tee	4
	f32.const	0x0p0
	local.get	4
	f32.const	0x0p0
	f32.ge  
	f32.select
	local.set	4
.LBB3_68:
	end_block                               # label40:
	local.get	0
	local.get	4
	f32.store	264
.LBB3_69:
	end_block                               # label39:
	local.get	0
	i64.const	0
	i64.store	232:p2align=2
	local.get	0
	i64.const	0
	i64.store	224:p2align=2
	local.get	0
	i64.const	0
	i64.store	252:p2align=2
	local.get	0
	f32.load	20
	f32.const	0x1.4p2
	f32.div 
	local.set	4
	local.get	0
	f32.load	24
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
	br_if   	0                               # 0: down to label42
# %bb.70:
	local.get	8
	local.get	0
	f32.load	276
	f32.mul 
	local.set	7
.LBB3_71:
	end_block                               # label42:
	i32.const	0
	local.set	6
	local.get	0
	i32.const	0
	i32.store	316
	local.get	12
	f32.const	0x0p0
	local.get	4
	f32.sub 
	f32.add 
	local.get	0
	f32.load	36
	local.tee	8
	local.get	0
	f32.load	44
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
	f32.load	40
	f32.mul 
	f32.mul 
	local.set	4
	f32.const	0x0p0
	local.set	8
	f32.const	0x0p0
	local.set	12
	local.get	0
	f32.load	256
	f32.const	0x0p0
	f32.ne  
	local.get	1
	i32.and 
	i32.const	1
	i32.ne  
	br_if   	4                               # 4: down to label5
	br      	2                               # 2: down to label7
.LBB3_72:
	end_block                               # label9:
	f32.const	0x0p0
	local.set	10
	f32.const	0x0p0
	local.set	4
.LBB3_73:
	end_block                               # label8:
	local.get	0
	f32.load	256
	f32.const	0x0p0
	f32.ne  
	local.get	1
	i32.and 
	i32.const	1
	i32.ne  
	br_if   	1                               # 1: down to label6
# %bb.74:
	local.get	12
	f32.const	0x0p0
	f32.ne  
	br_if   	1                               # 1: down to label6
# %bb.75:
	local.get	8
	local.set	12
	local.get	7
	f32.const	0x0p0
	f32.ne  
	br_if   	2                               # 2: down to label5
.LBB3_76:
	end_block                               # label7:
	local.get	0
	f32.load	260
	f32.const	0x0p0
	f32.ne  
	br_if   	0                               # 0: down to label6
# %bb.77:
	local.get	0
	i32.const	1056964608
	i32.store	260
	local.get	0
	f32.const	0x1p0
	f32.const	0x0p0
	local.get	0
	f32.load	16
	f32.const	0x0p0
	f32.gt  
	f32.select
	f32.store	256
.LBB3_78:
	end_block                               # label6:
	local.get	8
	local.set	12
.LBB3_79:
	end_block                               # label5:
	local.get	0
	local.get	10
	f32.store	312
	local.get	0
	local.get	5
	f32.store	300
	local.get	0
	local.get	4
	f32.store	296
	local.get	0
	local.get	5
	local.get	4
	f32.add 
	local.tee	7
	f32.store	304
	local.get	0
	local.get	4
	f32.const	0x1p-1
	f32.mul 
	local.get	5
	f32.const	-0x1p-1
	f32.mul 
	f32.add 
	f32.store	308
	local.get	0
	local.get	7
	local.get	0
	f32.load	360
	f32.add 
	f32.store	360
	local.get	0
	local.get	12
	local.get	0
	f32.load	364
	f32.add 
	f32.store	364
	i32.const	0
	local.set	1
	local.get	6
	i32.eqz
	br_if   	0                               # 0: down to label3
# %bb.80:
	local.get	0
	local.get	2
	f32.convert_i32_u
	f32.store	244
.LBB3_81:
	end_block                               # label3:
	local.get	0
	local.get	1
	i32.store	324
	local.get	1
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
