# Windows structured helper build layered on NetHack's supported MSYS2 build.
# Invoke from the repository src directory with this file as -f.

include ../sys/windows/GNUmakefile

NHEMAKEFILE = $(firstword $(MAKEFILE_LIST))
ONHE = $(O)nhengine
NHECFLAGS = $(CFLAGS) $(CFLAGSXTRA) $(COMMONDEF) $(DLBFLG) \
	-DTILES_IN_GLYPHMAP -D_LIB -DSHIM_GRAPHICS -DNOTTYGRAPHICS -DNOSHELL \
	-DLIBNH -DLIBNH_GRAPHICS
NHECPPFLAGS = $(CFLAGS) $(CPPFLAGSXTRA) $(COMMONDEF) $(DLBFLG) \
	-DTILES_IN_GLYPHMAP -D_LIB -DSHIM_GRAPHICS -DNOTTYGRAPHICS -DNOSHELL \
	-DLIBNH -DLIBNH_GRAPHICS
NHECOREOBJS = $(addprefix $(ONHE)/, $(filter-out windsound.o,$(COREOBJS))) $(ONHE)/tile.o
NHEOBJS = $(NHECOREOBJS) $(ONHE)/date.o $(ONHE)/winshim.o $(ONHE)/nhengine.o
ENGINE_TARGET ?= ../client/nethack-companion/engine/bin/windows-amd64/nhengine.exe

.PHONY: companion-engine
companion-engine: $(ENGINE_TARGET)

$(ENGINE_TARGET): $(NHEOBJS) $(LUALIB) $(HLHACKLIB)
	@mkdir -p $(dir $@)
	$(ld) $(LDFLAGS) -mconsole $^ $(HLHACKLIB) $(LIBS) -static -lstdc++ -o$@

$(ONHE)/nhengine.o: ../client/nethack-companion/engine/native/nhengine.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE)/winshim.o: ../win/shim/winshim.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE)/windmain.o: ../sys/windows/windmain.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE)/cppregex.o: ../sys/share/cppregex.cpp $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cxx) $(NHECPPFLAGS) $< -o$@

$(ONHE)/%.o: ../src/%.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE)/%.o: ../sys/share/%.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE)/%.o: ../sys/windows/%.c $(NHLUAH) $(NHEMAKEFILE) | $(ONHE)
	$(cc) $(NHECFLAGS) $< -o$@

$(ONHE):
	@mkdir -p $@
