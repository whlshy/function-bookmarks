.PHONY: all clean
CC := gcc

define BANNER
	@echo "=== $(1) ==="
endef

all: build

build: CFLAGS += -O2
build: main.o
	$(call BANNER,build)
	$(CC) -o app main.o

%.o: %.c
	$(CC) -c $< -o $@

clean::
	rm -f app *.o
